import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ask } from "../src/lib/ask";
import { closePool, getPool } from "../src/lib/db";
import { newDocumentId, storePrivateDocument } from "../src/lib/documents";
import { extractPages, prepareDocument } from "../src/lib/ingest";
import { hashToken } from "../src/lib/session";

/**
 * Avalia um PDF que não faz parte do repositório. O arquivo apontado por EVAL_LOCAL_FILE
 * (fora do repo, ignorado pelo git) tem este formato:
 * { "pdf": "caminho/do/arquivo.pdf", "questions": [{ "question": "...", "pages": [17] }, { "question": "...", "pages": null }] }
 * `pages` null significa que a pergunta deve ser recusada.
 */
const fileSchema = z.object({
  pdf: z.string().min(1),
  questions: z.array(z.object({ question: z.string().min(3), pages: z.array(z.number().int().positive()).nullable() })).min(1),
});

async function main() {
  const file = process.env.EVAL_LOCAL_FILE;
  if (!file) throw new Error("Defina EVAL_LOCAL_FILE com o caminho do JSON de avaliação (fora do repositório).");
  const spec = fileSchema.parse(JSON.parse(await readFile(file, "utf8")));
  const bytes = await readFile(path.resolve(path.dirname(file), spec.pdf));

  const sessionHash = hashToken(randomBytes(32).toString("base64url"));
  const id = newDocumentId();
  const prepared = await prepareDocument(await extractPages(new Uint8Array(bytes)));
  await storePrivateDocument({
    id,
    title: "Documento local de avaliação",
    fileName: path.basename(spec.pdf),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sessionHash,
    prepared,
  });

  let failures = 0;
  try {
    for (const [i, item] of spec.questions.entries()) {
      const r = await ask(item.question, { collection: "minha", sessionHash });
      const pages = r.citations.map((c) => c.page);
      const ok = item.pages ? r.grounded && pages.some((p) => item.pages?.includes(p)) : !r.grounded;
      if (!ok) failures++;
      console.log(`${ok ? "OK  " : "FAIL"} #${i + 1} grounded=${r.grounded} páginas=[${pages.join(", ")}] esperado=${item.pages ? `[${item.pages.join(", ")}]` : "recusa"} | ${item.question}`);
    }
  } finally {
    await getPool().query("DELETE FROM documents WHERE id = $1", [id]);
  }
  console.log(`\n${spec.questions.length - failures}/${spec.questions.length} corretas`);
  if (failures > 0) process.exitCode = 1;
}

main()
  .catch((error: Error) => {
    console.error("Falha no eval local:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
