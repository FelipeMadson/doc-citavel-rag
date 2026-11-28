import { getDocumentProxy } from "unpdf";

import type { PoolClient } from "pg";
import { chunkDocument, embeddingText, type Chunk, type RawPage } from "./chunking";
import { toVectorLiteral } from "./db";
import { embed } from "./embeddings";

type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

const BATCH = 16;

export interface PreparedDocument {
  pages: RawPage[];
  chunks: Chunk[];
  vectors: number[][];
}

/** Limite do PDF ou do texto extraído: vira 422 na API. */
export class PdfLimitError extends Error {}

export const MAX_TEXT_CHARS = 1_500_000;
export const EXTRACT_TIMEOUT_MS = 15_000;

/** Abre o PDF uma única vez, sem copiar o buffer (o chamador não deve reutilizá-lo depois). */
export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  return getDocumentProxy(bytes);
}

export interface ReadOptions {
  maxChars?: number;
  timeoutMs?: number;
}

/** Extrai o texto por página (ordem física), com teto de caracteres e de tempo. */
export async function readPages(pdf: PDFDocumentProxy, options: ReadOptions = {}): Promise<RawPage[]> {
  const { maxChars = MAX_TEXT_CHARS, timeoutMs = EXTRACT_TIMEOUT_MS } = options;
  const deadline = Date.now() + timeoutMs;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void pdf.loadingTask.destroy().catch(() => undefined);
      reject(new PdfLimitError(`A leitura do PDF passou de ${Math.round(timeoutMs / 1000)} s.`));
    }, timeoutMs);
  });
  const work = (async () => {
    const pages: RawPage[] = [];
    let total = 0;
    for (let n = 1; n <= pdf.numPages; n++) {
      if (Date.now() > deadline) throw new PdfLimitError(`A leitura do PDF passou de ${Math.round(timeoutMs / 1000)} s.`);
      const content = await (await pdf.getPage(n)).getTextContent();
      const text = content.items
        .filter((item) => "str" in item && item.str != null)
        .map((item) => ("str" in item ? item.str : "") + ("hasEOL" in item && item.hasEOL ? "\n" : ""))
        .join("")
        .trim();
      total += text.length;
      if (total > maxChars) throw new PdfLimitError(`O texto do PDF passa de ${maxChars.toLocaleString("pt-BR")} caracteres.`);
      pages.push({ page: n, text });
    }
    return pages;
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined);
  }
}

/** Atalho para scripts: abre (com cópia do buffer), lê e fecha. */
export async function extractPages(bytes: Uint8Array): Promise<RawPage[]> {
  const pdf = await openPdf(new Uint8Array(bytes));
  try {
    return await readPages(pdf);
  } finally {
    void pdf.loadingTask.destroy().catch(() => undefined);
  }
}

export class ChunkLimitError extends Error {
  constructor(readonly count: number, readonly max: number) {
    super(`O PDF gerou ${count} trechos; o limite é ${max}.`);
  }
}

/**
 * Divide em trechos e só então gera embeddings. Com `maxChunks`, recusa (sem calcular nenhum
 * embedding) um documento sem trechos ou com trechos demais.
 */
export async function prepareDocument(pages: RawPage[], maxChunks?: number): Promise<PreparedDocument> {
  const chunks = chunkDocument(pages);
  if (maxChunks !== undefined && (chunks.length === 0 || chunks.length > maxChunks)) {
    throw new ChunkLimitError(chunks.length, maxChunks);
  }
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
