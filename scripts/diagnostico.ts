import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { composeAnswer, extractiveProvider } from "../src/lib/answer";
import { closePool } from "../src/lib/db";
import { hybridSearch } from "../src/lib/search";

/** Diagnóstico por pergunta: candidatos (rótulo, cosseno, posição textual/vetorial) e citações. Uso: npm run diagnostico -- eval/perguntas-holdout.jsonl */
async function main() {
  const file = process.argv[2] ?? "eval/perguntas-holdout.jsonl";
  const lines = (await readFile(path.resolve(file), "utf8")).split("\n").filter(Boolean);
  for (const line of lines) {
    const q = JSON.parse(line) as { id: string; pergunta: string; gabarito: { artigo: number; paragrafo: string | null; inciso: string | null } | null };
    const cands = await hybridSearch(q.pergunta, { top: 5 });
    const ans = await composeAnswer(q.pergunta, cands, extractiveProvider);
    const g = q.gabarito ? `Art.${q.gabarito.artigo} §${q.gabarito.paragrafo ?? "-"} inc ${q.gabarito.inciso ?? "-"}` : "RECUSAR";
    console.log(`\n${q.id} [${g}] grounded=${ans.grounded} :: ${q.pergunta}`);
    console.log(`  termos faltando: ${cands[0]?.missingTerms?.join(",") ?? ""}`);
    for (const c of cands) console.log(`  cand ${c.docId}:${c.norma?.label ?? `p${c.page}`} cos=${c.cosine.toFixed(3)} r=${c.ranks.text}/${c.ranks.vector} sec=${c.sectionHit ? 1 : 0} all=${c.allTerms ? 1 : 0}`);
    for (const c of ans.citations) console.log(`  cit ${c.label ?? `p${c.page}`}: ${c.snippet.slice(0, 100)}`);
  }
}
main().finally(closePool);
