import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { extractText, getDocumentProxy } from "unpdf";
import { chunkDocument, embeddingText } from "../src/lib/chunking";
import { closePool, getPool, toVectorLiteral } from "../src/lib/db";
import { embed } from "../src/lib/embeddings";

const sourceSchema = z.array(
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    title: z.string().min(1),
    file: z.string().min(1),
    sourceUrl: z.url({ protocol: /^https?$/ }),
    license: z.string(),
  }),
);

const BATCH = 16;
const FORCE = process.argv.includes("--force");

async function ingestOne(source: z.infer<typeof sourceSchema>[number], dataDir: string): Promise<string> {
  const pool = getPool();
  const bytes = await readFile(path.join(dataDir, source.file));
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const existing = await pool.query<{ sha256: string }>("SELECT sha256 FROM documents WHERE id = $1", [source.id]);
  if (!FORCE && existing.rows[0]?.sha256 === sha256) return `${source.id}: sem mudanças (hash igual), ignorado`;

  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text.map((t, i) => ({ page: i + 1, text: t.trim() }));
  const chunks = chunkDocument(pages);

  const vectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    vectors.push(...(await embed(chunks.slice(i, i + BATCH).map(embeddingText))));
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM documents WHERE id = $1", [source.id]);
    await client.query(
      `INSERT INTO documents (id, title, source_url, file_name, sha256, page_count)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [source.id, source.title, source.sourceUrl, source.file, sha256, pages.length],
    );
    for (const p of pages) {
      await client.query("INSERT INTO pages (doc_id, page, text) VALUES ($1, $2, $3)", [source.id, p.page, p.text]);
    }
    for (const [i, c] of chunks.entries()) {
      await client.query(
        `INSERT INTO chunks (doc_id, page, section, position, content, embedding)
         VALUES ($1, $2, $3, $4, $5, $6::vector)`,
        [source.id, c.page, c.section, c.position, c.content, toVectorLiteral(vectors[i] as number[])],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return `${source.id}: ${pages.length} páginas, ${chunks.length} trechos indexados`;
}

async function main() {
  const dataDir = path.join(process.cwd(), "data");
  const sources = sourceSchema.parse(JSON.parse(await readFile(path.join(dataDir, "sources.json"), "utf8")));
  for (const source of sources) console.info(await ingestOne(source, dataDir));
}

main()
  .catch((error: Error) => {
    console.error("Falha na ingestão:", error.message);
    process.exitCode = 1;
  })
  .finally(closePool);
