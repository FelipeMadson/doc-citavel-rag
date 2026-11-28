import "dotenv/config";
import { ask } from "../src/lib/ask";
import { closePool } from "../src/lib/db";
import { REGRESSION_QUESTIONS } from "../tests/regression-questions";

async function probe(question: string) {
  const r = await ask(question);
  console.log(`\n? ${question}\n  grounded=${r.grounded}`);
  for (const c of r.candidates) {
    console.log(`  - ${c.docId} p.${c.page} cos=${c.cosine.toFixed(3)} rrf=${c.rrf.toFixed(4)} r=${c.ranks.text}/${c.ranks.vector} | ${c.content.slice(0, 90).replace(/\n/g, " ")}`);
  }
}

async function main() {
  const adhoc = process.argv.slice(2).join(" ").trim();
  if (adhoc) return probe(adhoc);

  let failures = 0;
  for (const [i, item] of REGRESSION_QUESTIONS.entries()) {
    const r = await ask(item.question);
    const pages = r.citations.map((c) => `${c.docId}:p${c.page}`);
    let ok: boolean;
    if (item.expected) {
      const exp = item.expected;
      ok = r.grounded && r.citations.some((c) => c.docId === exp.docId && exp.pages.includes(c.page));
    } else {
      ok = !r.grounded;
    }
    if (!ok) failures++;
    const best = Math.max(0, ...r.candidates.map((c) => c.cosine)).toFixed(3);
    console.log(`${ok ? "OK  " : "FAIL"} #${i + 1} grounded=${r.grounded} melhorCos=${best} citações=[${pages.join(", ")}] | ${item.question}`);
  }
  console.log(`\n${REGRESSION_QUESTIONS.length - failures}/${REGRESSION_QUESTIONS.length} corretas`);
  if (failures > 0) process.exitCode = 1;
}

main().finally(closePool);
