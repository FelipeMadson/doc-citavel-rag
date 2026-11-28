import "dotenv/config";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { composeAnswer, extractiveProvider } from "../src/lib/answer";
import { closePool } from "../src/lib/db";
import { formatCitation } from "../src/lib/normas/parser";
import { hybridSearch, type Candidate, type SearchOptions } from "../src/lib/search";
import { loadQuestions, type EvalQuestion } from "../eval/perguntas";

/**
 * Avaliação de recuperação e citação sobre eval/perguntas.jsonl (ver eval/README.md).
 * Uso: npm run eval            -> imprime as tabelas e grava eval/resultados.md
 *      npm run eval -- --dry   -> só imprime
 *      npm run eval -- "pergunta livre" -> mostra os candidatos de cada variante
 */

/**
 * As três primeiras fixam o chunking por página/parágrafo (a linha de base da etapa 1). A última usa o chunking
 * que vale em cada documento (artigo no regulamento do IFB), que é o que a API faz.
 */
const MODES = [
  { id: "vector", nome: "Só vetor (página)", mode: "vector", chunking: "pagina" },
  { id: "text", nome: "Só tsvector (página)", mode: "text", chunking: "pagina" },
  { id: "hybrid", nome: "Híbrido RRF (página)", mode: "hybrid", chunking: "pagina" },
  { id: "hybrid-artigo", nome: "Híbrido + chunk por artigo", mode: "hybrid", chunking: undefined },
] as const;
type Variant = (typeof MODES)[number];
type Mode = Variant["id"];
const ARTICLE_VARIANT: Mode = "hybrid-artigo";

const KS = [1, 3, 5] as const;
const RESULTS_FILE = path.join(import.meta.dirname, "..", "eval", "resultados.md");

interface Outcome {
  question: EvalQuestion;
  /** Posição (1-based) do primeiro trecho que cobre a página certa; 0 = fora do top 5. */
  rank: number;
  grounded: boolean;
  citedRightPage: boolean;
  citedRightArticle: boolean;
  citedRightUnit: boolean;
  top: string;
}

/** O trecho cobre alguma página do gabarito? Trecho por artigo cobre de onde começa até onde termina. */
function coversPage(c: Candidate, pages: number[]): boolean {
  const start = c.norma ? c.norma.node.pageStart : c.page;
  const end = c.norma ? c.norma.node.pageEnd : c.page;
  return pages.some((p) => p >= start && p <= end);
}

function rankOf(q: EvalQuestion, candidates: Candidate[]): number {
  const g = q.gabarito;
  if (!g) return 0;
  return candidates.findIndex((c) => c.docId === q.documento && coversPage(c, g.paginas)) + 1;
}

/** Subunidade do gabarito como rótulo ("Art. 22, §2º, II"); "I-IX" é um intervalo do caput e fica de fora. */
function expectedLabel(g: NonNullable<EvalQuestion["gabarito"]>): string {
  const inciso = g.inciso && /^[IVXLC]+$/.test(g.inciso) ? g.inciso : null;
  return formatCitation({ artigo: g.artigo, paragrafo: g.paragrafo, inciso });
}

async function run(variant: Variant, questions: EvalQuestion[]): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const question of questions) {
    const scope: SearchOptions = { mode: variant.mode, top: 5, chunking: variant.chunking };
    const candidates = await hybridSearch(question.pergunta, scope);
    const answer = await composeAnswer(question.pergunta, candidates, extractiveProvider);
    const g = question.gabarito;
    const mine = answer.citations.filter((c) => c.docId === question.documento);
    const want = g ? expectedLabel(g) : "";
    out.push({
      question,
      rank: rankOf(question, candidates),
      grounded: answer.grounded,
      citedRightPage: Boolean(g) && mine.some((c) => g?.paginas.includes(c.page)),
      citedRightArticle: Boolean(g) && mine.some((c) => c.artigo === g?.artigo),
      citedRightUnit: Boolean(g) && mine.some((c) => c.label === want || c.label?.startsWith(`${want},`)),
      top: candidates
        .slice(0, 3)
        .map((c) => `${c.docId === "ifb-odp-graduacao" ? "" : `${c.docId}:`}${c.norma ? c.norma.label : `p${c.page}`}`)
        .join(", "),
    });
  }
  return out;
}

const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}% (${n}/${d})`);

function summarize(outcomes: Outcome[]) {
  const answerable = outcomes.filter((o) => o.question.gabarito);
  const refusals = outcomes.filter((o) => o.question.recusa);
  return {
    recall: KS.map((k) => answerable.filter((o) => o.rank > 0 && o.rank <= k).length),
    citedRight: answerable.filter((o) => o.citedRightPage).length,
    citedArticle: answerable.filter((o) => o.citedRightArticle).length,
    citedUnit: answerable.filter((o) => o.citedRightUnit).length,
    answeredWhenShould: answerable.filter((o) => o.grounded).length,
    refusedRight: refusals.filter((o) => !o.grounded).length,
    nAnswerable: answerable.length,
    nRefusals: refusals.length,
  };
}

function gitInfo(): { commit: string; dirty: boolean } {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", cwd: path.join(import.meta.dirname, "..") }).trim();
  return { commit: git("rev-parse", "--short", "HEAD"), dirty: git("status", "--porcelain", "--", "src", "scripts", "eval", "db").length > 0 };
}

async function adhoc(question: string) {
  for (const m of MODES) {
    const candidates = await hybridSearch(question, { mode: m.mode, chunking: m.chunking });
    console.log(`\n[${m.nome}] ${question}`);
    for (const c of candidates) {
      const where = c.norma ? c.norma.label : `p.${c.page}`;
      console.log(`  - ${c.docId} ${where} cos=${c.cosine.toFixed(3)} rrf=${c.rrf.toFixed(4)} r=${c.ranks.text}/${c.ranks.vector} | ${c.content.slice(0, 90).replace(/\n/g, " ")}`);
    }
  }
}

const HEADER =
  "| Variante | recall@1 | recall@3 | recall@5 | citou a página certa | citou o artigo certo | citou a subunidade certa (§/inciso) | respondeu quando havia resposta | recusa correta |\n|---|---|---|---|---|---|---|---|---|";

function table(results: Map<Mode, Outcome[]>, keep: (o: Outcome) => boolean): string {
  const rows = MODES.map((m) => {
    const s = summarize((results.get(m.id) as Outcome[]).filter(keep));
    const byArticle = m.id === ARTICLE_VARIANT;
    const recall = s.recall.map((r) => pct(r, s.nAnswerable)).join(" | ");
    const article = byArticle ? pct(s.citedArticle, s.nAnswerable) : "n/a";
    const unit = byArticle ? pct(s.citedUnit, s.nAnswerable) : "n/a";
    return `| ${m.nome} | ${recall} | ${pct(s.citedRight, s.nAnswerable)} | ${article} | ${unit} | ${pct(s.answeredWhenShould, s.nAnswerable)} | ${pct(s.refusedRight, s.nRefusals)} |`;
  });
  return [HEADER, ...rows].join("\n");
}

async function main() {
  const args = process.argv.slice(2);
  const adhocQuestion = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (adhocQuestion) return adhoc(adhocQuestion);

  // --split=dev: só as perguntas de desenvolvimento, para ajustar limiar e recusa sem olhar o teste.
  const only = args.find((a) => a.startsWith("--split="))?.slice(8);
  const holdout = only === "holdout";
  const holdoutFile = path.join(import.meta.dirname, "..", "eval", "perguntas-holdout.jsonl");
  const questions = (await loadQuestions(holdout ? holdoutFile : undefined)).filter((q) => !only || q.split === only);
  if (questions.length === 0) throw new Error(`Nenhuma pergunta disponível para o conjunto ${only ?? "padrão"}.`);
  const results = new Map<Mode, Outcome[]>();
  for (const m of MODES) results.set(m.id, await run(m, questions));

  if (holdout || args.includes("--resumo")) {
    console.log(table(results, () => true));
    return;
  }

  const isTest = (o: Outcome) => o.question.split === "teste";
  const isDev = (o: Outcome) => o.question.split === "dev";
  const variant = results.get(ARTICLE_VARIANT) as Outcome[];
  const t = summarize(variant.filter(isTest));
  const d = summarize(variant.filter(isDev));

  const misses = (keep: (o: Outcome) => boolean) =>
    variant
      .filter(keep)
      .filter((o) => (o.question.gabarito && !o.citedRightArticle) || (o.question.recusa && o.grounded))
      .map((o) => {
        const g = o.question.gabarito;
        const expected = g ? `${expectedLabel(g)} (p. ${g.paginas.join("/")})` : "recusar";
        return `| ${o.question.id} | ${o.question.pergunta} | ${expected} | ${o.grounded ? `respondeu (top: ${o.top})` : "recusou"} |`;
      });
  const missTable = (rows: string[]) =>
    rows.length ? `| id | pergunta | gabarito | o que a variante por artigo fez |\n|---|---|---|---|\n${rows.join("\n")}` : "Nenhuma.";

  const { commit, dirty } = gitInfo();
  const date = new Date().toISOString().slice(0, 10);
  const md = [
    "# Resultados da avaliação",
    "",
    `Data: ${date} · commit do código medido: \`${commit}\`${dirty ? " (+ alterações locais ainda não commitadas)" : ""}`,
    "",
    `${t.nAnswerable + d.nAnswerable} perguntas com gabarito (regulamento de graduação do IFB) e ${t.nRefusals + d.nRefusals} fora do documento, com recusa esperada. Banco: 3 PDFs de exemplo disputando o ranking. Embeddings multilíngues locais, resposta extrativa (sem LLM). Como pontuar e quem escreveu: [README](README.md).`,
    "",
    `Os conjuntos de **desenvolvimento** (${d.nAnswerable} com gabarito + ${d.nRefusals} de recusa) e de **regressão histórica** (${t.nAnswerable} + ${t.nRefusals}) servem para comparar versões. A medição independente usa --split=holdout.`,
    "",
    "## Teste",
    "",
    table(results, isTest),
    "",
    "## Desenvolvimento",
    "",
    table(results, isDev),
    "",
    "## Tudo junto",
    "",
    table(results, () => true),
    "",
    'recall@k = um trecho que cobre a página do gabarito aparece entre os k primeiros devolvidos (trecho por artigo cobre as páginas em que o artigo está). "Citou a página certa" = o sistema respondeu e alguma citação final aponta para a página do gabarito. "Citou o artigo certo" e "a subunidade certa" só existem nos trechos por artigo: a citação traz o rótulo (ex.: Art. 22, §2º, II) e ele é igual ao do gabarito ou está dentro dele.',
    "",
    "## Teste: onde a variante por artigo não citou o artigo certo",
    "",
    missTable(misses(isTest)),
    "",
    "## Desenvolvimento: idem",
    "",
    missTable(misses(isDev)),
    "",
    "Reprodução: `npm run download && npm run db:migrate && npm run ingest -- --force && npm run eval`.",
    "",
  ].join("\n");

  console.log(`\n## Teste\n${table(results, isTest)}\n\n## Dev\n${table(results, isDev)}\n\n## Tudo\n${table(results, () => true)}`);
  console.log("\nErros (teste):");
  for (const m of misses(isTest)) console.log(m);
  console.log("\nErros (dev):");
  for (const m of misses(isDev)) console.log(m);
  if (!args.includes("--dry") && !only) {
    await writeFile(RESULTS_FILE, md, "utf8");
    console.log(`\nGravado em ${path.relative(process.cwd(), RESULTS_FILE)}`);
  }
}

main()
  .catch((error: Error) => {
    console.error("Falha no eval:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
