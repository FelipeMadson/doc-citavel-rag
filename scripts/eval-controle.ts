import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { composeAnswer, extractiveProvider } from "../src/lib/answer";
import { closePool } from "../src/lib/db";
import { formatCitation } from "../src/lib/normas/parser";
import { hybridSearch, type SearchOptions } from "../src/lib/search";
import { questionSchema } from "../eval/perguntas";

/**
 * Mede eval/perguntas-controle.jsonl (Regimento Geral do IFCE, corpus novo nunca usado
 * para ajustar limiar/código) em busca geral e restrita a docId. Reaproveita o schema de
 * eval/perguntas.ts; não altera eval.ts nem o algoritmo em src/lib.
 * Uso: npm run eval:controle
 */

const FILE = path.join(import.meta.dirname, "..", "eval", "perguntas-controle.jsonl");
const DOC_ID = "ifce-regimento-geral";

async function loadControle() {
  const lines = (await readFile(FILE, "utf8")).split("\n").filter((l) => l.trim());
  return lines.map((l) => questionSchema.parse(JSON.parse(l)));
}

async function runScope(questions: Awaited<ReturnType<typeof loadControle>>, docId: string | null) {
  let article = 0;
  let unit = 0;
  let answered = 0;
  let refusedRight = 0;
  let outOfDoc = 0;
  const nAnswerable = questions.filter((q) => q.gabarito).length;
  const nRefusals = questions.filter((q) => q.recusa).length;
  for (const q of questions) {
    const opts: SearchOptions = { top: 5, docId: docId ?? undefined };
    const candidates = await hybridSearch(q.pergunta, opts);
    const answer = await composeAnswer(q.pergunta, candidates, extractiveProvider);
    const mine = answer.citations.filter((c) => c.docId === DOC_ID);
    const foreign = answer.citations.filter((c) => c.docId !== DOC_ID);
    if (foreign.length > 0) {
      outOfDoc++;
      if (process.env.VERBOSE) console.log(`  (${docId ?? "geral"} ${q.id}: citação fora do documento: ${foreign.map((c) => `${c.docId}:${c.label ?? c.page}`).join(";")})`);
    }
    if (q.gabarito) {
      const inciso = q.gabarito.inciso && /^[IVXLC]+$/.test(q.gabarito.inciso) ? q.gabarito.inciso : null;
      const want = formatCitation({ artigo: q.gabarito.artigo, paragrafo: q.gabarito.paragrafo, inciso });
      const gotArticle = mine.some((c) => c.artigo === q.gabarito?.artigo);
      const gotUnit = mine.some((c) => c.label === want || c.label?.startsWith(`${want},`));
      if (answer.grounded) answered++;
      if (gotArticle) article++;
      if (gotUnit) unit++;
      if (process.env.VERBOSE) console.log(`${docId ?? "geral"} ${q.id}: quer=${want} tem=${answer.grounded ? mine.map((c) => c.label).join(";") : "recusou"} artigo=${gotArticle} subunidade=${gotUnit}`);
    } else if (q.recusa) {
      if (!answer.grounded) refusedRight++;
      if (process.env.VERBOSE) console.log(`${docId ?? "geral"} ${q.id}: ${answer.grounded ? `respondeu (top: ${mine.map((c) => c.label).join(";")})` : "recusou corretamente"}`);
    }
  }
  return { article, unit, answered, refusedRight, outOfDoc, nAnswerable, nRefusals };
}

const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}% (${n}/${d})`);

async function main() {
  const questions = await loadControle();
  const geral = await runScope(questions, null);
  const porDoc = await runScope(questions, DOC_ID);
  console.log(`Perguntas: ${questions.length} (${geral.nAnswerable} com gabarito + ${geral.nRefusals} de recusa)`);
  console.log("\n| Métrica | Busca geral | Busca por docId |");
  console.log("|---|---|---|");
  console.log(`| citou o artigo certo | ${pct(geral.article, geral.nAnswerable)} | ${pct(porDoc.article, porDoc.nAnswerable)} |`);
  console.log(`| citou a subunidade certa | ${pct(geral.unit, geral.nAnswerable)} | ${pct(porDoc.unit, porDoc.nAnswerable)} |`);
  console.log(`| respondeu quando havia resposta | ${pct(geral.answered, geral.nAnswerable)} | ${pct(porDoc.answered, porDoc.nAnswerable)} |`);
  console.log(`| recusa correta | ${pct(geral.refusedRight, geral.nRefusals)} | ${pct(porDoc.refusedRight, porDoc.nRefusals)} |`);
  console.log(`| citou fonte fora do documento esperado | ${geral.outOfDoc}/${questions.length} | ${porDoc.outOfDoc}/${questions.length} |`);
}

main()
  .catch((error: Error) => {
    console.error("Falha no eval:controle:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
