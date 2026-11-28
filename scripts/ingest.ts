import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { closePool, getPool } from "../src/lib/db";
import { extractPages, insertDocument, prepareDocument } from "../src/lib/ingest";

const sourceSchema = z.array(
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    title: z.string().min(1),
    file: z.string().min(1),
    sourceUrl: z.url({ protocol: /^https?$/ }),
    license: z.string(),
    /** false: o PDF só serve para medir o parser (npm run normas:cobertura) e não entra no índice. */
    ingest: z.boolean().default(true),
  }),
);

const FORCE = process.argv.includes("--force");

async function ingestOne(source: z.infer<typeof sourceSchema>[number], dataDir: string): Promise<string> {
  const pool = getPool();
  const bytes = await readFile(path.join(dataDir, source.file));
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const existing = await pool.query<{ sha256: string }>("SELECT sha256 FROM documents WHERE id = $1", [source.id]);
  if (!FORCE && existing.rows[0]?.sha256 === sha256) return `${source.id}: sem mudanças (hash igual), ignorado`;

  const pages = await extractPages(bytes);
  const prepared = await prepareDocument(pages, undefined, { withBaseline: true });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM documents WHERE id = $1", [source.id]);
    await insertDocument(
      client,
      { id: source.id, title: source.title, sourceUrl: source.sourceUrl, fileName: source.file, sha256, collection: "exemplos", sessionHash: null, expiresAt: null },
      prepared,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return `${source.id}: ${pages.length} páginas, ${prepared.chunks.length} trechos indexados (chunking por ${prepared.chunking === "artigo" ? "artigo" : "página"})`;
}

async function main() {
  const dataDir = path.join(process.cwd(), "data");
  const sources = sourceSchema.parse(JSON.parse(await readFile(path.join(dataDir, "sources.json"), "utf8")));
  for (const source of sources.filter((s) => s.ingest)) console.info(await ingestOne(source, dataDir));
}

main()
  .catch((error: Error) => {
    console.error("Falha na ingestão:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
