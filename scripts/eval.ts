import "dotenv/config";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { composeAnswer, extractiveProvider } from "../src/lib/answer";
import { closePool } from "../src/lib/db";
import { hybridSearch, type Candidate, type SearchOptions } from "../src/lib/search";
import { loadQuestions, type EvalQuestion } from "../eval/perguntas";

/**
 * Linha de base de recuperação sobre eval/perguntas.jsonl (ver eval/README.md).
 * Compara só vetor, só tsvector (full-text) e híbrido RRF, sobre o mesmo banco indexado.
 * Uso: npm run eval            -> imprime a tabela e grava eval/resultados.md
 *      npm run eval -- --dry   -> só imprime
 *      npm run eval -- "pergunta livre" -> mostra os candidatos de cada modo
 */
const MODES = [
  { id: "vector", nome: "Só vetor" },
  { id: "text", nome: "Só tsvector" },
  { id: "hybrid", nome: "Híbrido RRF" },
] as const;
type Mode = (typeof MODES)[number]["id"];

const KS = [1, 3, 5] as const;
const RESULTS_FILE = path.join(import.meta.dirname, "..", "eval", "resultados.md");

interface Outcome {
  question: EvalQuestion;
  /** Posição (1-based) do primeiro trecho da página certa; 0 = fora do top 5. */
  rank: number;
  grounded: boolean;
  citedRightPage: boolean;
  top: string;
}

function rankOf(q: EvalQuestion, candidates: Candidate[]): number {
  const g = q.gabarito;
  if (!g) return 0;
  const i = candidates.findIndex((c) => c.docId === q.documento && g.paginas.includes(c.page));
  return i + 1;
}

async function run(mode: Mode, questions: EvalQuestion[]): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const question of questions) {
    const scope: SearchOptions = { mode, top: 5 };
    const candidates = await hybridSearch(question.pergunta, scope);
    const answer = await composeAnswer(question.pergunta, candidates, extractiveProvider);
    const g = question.gabarito;
    out.push({
      question,
      rank: rankOf(question, candidates),
      grounded: answer.grounded,
      citedRightPage: Boolean(g) && answer.citations.some((c) => c.docId === question.documento && g?.paginas.includes(c.page)),
      top: candidates
        .slice(0, 3)
        .map((c) => `${c.docId === "ifb-odp-graduacao" ? "" : `${c.docId}:`}p${c.page}`)
        .join(", "),
    });
  }
  return out;
}

const pct = (n: number, d: number) => `${((n / d) * 100).toFixed(1)}% (${n}/${d})`;

function summarize(outcomes: Outcome[]) {
  const answerable = outcomes.filter((o) => o.question.gabarito);
  const refusals = outcomes.filter((o) => o.question.recusa);
  return {
    recall: KS.map((k) => answerable.filter((o) => o.rank > 0 && o.rank <= k).length),
    citedRight: answerable.filter((o) => o.citedRightPage).length,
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
    const candidates = await hybridSearch(question, { mode: m.id });
    console.log(`\n[${m.nome}] ${question}`);
    for (const c of candidates) console.log(`  - ${c.docId} p.${c.page} cos=${c.cosine.toFixed(3)} rrf=${c.rrf.toFixed(4)} r=${c.ranks.text}/${c.ranks.vector} | ${c.content.slice(0, 90).replace(/\n/g, " ")}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const adhocQuestion = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  if (adhocQuestion) return adhoc(adhocQuestion);

  const questions = await loadQuestions();
  const results = new Map<Mode, Outcome[]>();
  for (const m of MODES) results.set(m.id, await run(m.id, questions));

  const sums = MODES.map((m) => ({ ...m, s: summarize(results.get(m.id) as Outcome[]) }));
  const first = (sums[0] as (typeof sums)[number]).s;
  const header = "| Modo | recall@1 | recall@3 | recall@5 | citou a página certa | respondeu quando havia resposta | recusa correta (fora do documento) |\n|---|---|---|---|---|---|---|";
  const rows = sums.map(
    ({ nome, s }) =>
      `| ${nome} | ${s.recall.map((r) => pct(r, s.nAnswerable)).join(" | ")} | ${pct(s.citedRight, s.nAnswerable)} | ${pct(s.answeredWhenShould, s.nAnswerable)} | ${pct(s.refusedRight, s.nRefusals)} |`,
  );
  const table = [header, ...rows].join("\n");

  const hybrid = results.get("hybrid") as Outcome[];
  const misses = hybrid
    .filter((o) => (o.question.gabarito && o.rank === 0) || (o.question.recusa && o.grounded))
    .map((o) => {
      const g = o.question.gabarito;
      const expected = g ? `Art. ${g.artigo}${g.paragrafo ? `, §${g.paragrafo}` : ""}${g.inciso ? `, ${g.inciso}` : ""} (p. ${g.paginas.join("/")})` : "recusar";
      return `| ${o.question.id} | ${o.question.pergunta} | ${expected} | ${o.grounded ? `respondeu (top: ${o.top})` : "recusou"} |`;
    });

  const { commit, dirty } = gitInfo();
  const date = new Date().toISOString().slice(0, 10);
  const md = [
    "# Resultados da avaliação",
    "",
    `Data: ${date} · commit do código medido: \`${commit}\`${dirty ? " (+ alterações locais ainda não commitadas)" : ""}`,
    "",
    `${first.nAnswerable} perguntas com gabarito (documento: regulamento de graduação do IFB) e ${first.nRefusals} fora do documento, com recusa esperada. Banco: 3 PDFs de exemplo indexados, ${3} documentos disputando o ranking. Embeddings multilíngues locais, \`MIN_COSINE\`=0,35, resposta extrativa (sem LLM). Como pontuar: [README](README.md).`,
    "",
    table,
    "",
    "recall@k = a página certa aparece entre os k primeiros trechos devolvidos. \"Citou a página certa\" = o sistema respondeu e alguma citação final aponta para a página do gabarito.",
    "",
    "## Perguntas que o híbrido erra",
    "",
    misses.length ? "| id | pergunta | gabarito | o que o híbrido fez |\n|---|---|---|---|\n" + misses.join("\n") : "Nenhuma.",
    "",
    "Reprodução: `npm run download && npm run ingest && npm run eval`.",
    "",
  ].join("\n");

  console.log(`\n${table}\n\nErros do híbrido: ${misses.length}`);
  for (const m of misses) console.log(m);
  if (!args.includes("--dry")) {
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
