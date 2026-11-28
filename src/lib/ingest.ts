import { extractText, getDocumentProxy } from "unpdf";
import type { PoolClient } from "pg";
import { chunkDocument, embeddingText, type Chunk, type RawPage } from "./chunking";
import { toVectorLiteral } from "./db";
import { embed } from "./embeddings";

const BATCH = 16;

export interface PreparedDocument {
  pages: RawPage[];
  chunks: Chunk[];
  vectors: number[][];
}

/** Lê o PDF e devolve o texto por página (ordem física). */
export async function extractPages(bytes: Uint8Array): Promise<RawPage[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((t, i) => ({ page: i + 1, text: t.trim() }));
}

/** Número de páginas sem extrair o texto (para validar limites antes do trabalho pesado). */
export async function countPages(bytes: Uint8Array): Promise<number> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  return pdf.numPages;
}

export async function prepareDocument(pages: RawPage[]): Promise<PreparedDocument> {
  const chunks = chunkDocument(pages);
  const vectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    vectors.push(...(await embed(chunks.slice(i, i + BATCH).map(embeddingText))));
  }
  return { pages, chunks, vectors };
}

export interface StoredDocument {
  id: string;
  title: string;
  sourceUrl: string | null;
  fileName: string;
  sha256: string;
  collection: "exemplos" | "minha";
  sessionHash: string | null;
  expiresAt: Date | null;
}

/** Insere documento, páginas e trechos. O chamador controla a transação. */
export async function insertDocument(client: PoolClient, doc: StoredDocument, prepared: PreparedDocument): Promise<void> {
  await client.query(
    `INSERT INTO documents (id, title, source_url, file_name, sha256, page_count, collection, session_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [doc.id, doc.title, doc.sourceUrl, doc.fileName, doc.sha256, prepared.pages.length, doc.collection, doc.sessionHash, doc.expiresAt],
  );
  for (const p of prepared.pages) {
    await client.query("INSERT INTO pages (doc_id, page, text) VALUES ($1, $2, $3)", [doc.id, p.page, p.text]);
  }
  for (const [i, c] of prepared.chunks.entries()) {
    await client.query(
      `INSERT INTO chunks (doc_id, page, section, position, content, embedding, collection, session_hash)
       VALUES ($1, $2, $3, $4, $5, $6::vector, $7, $8)`,
      [doc.id, c.page, c.section, c.position, c.content, toVectorLiteral(prepared.vectors[i] as number[]), doc.collection, doc.sessionHash],
    );
  }
}
