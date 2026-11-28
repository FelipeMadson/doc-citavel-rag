import { getDocumentProxy } from "unpdf";

import type { PoolClient } from "pg";
import { chunkDocument, embeddingText, type Chunk, type RawPage } from "./chunking";
import { chunkNormas } from "./normas/chunks";
import { toVectorLiteral } from "./db";
import { embed } from "./embeddings";

type PDFDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

const BATCH = 16;

export interface PreparedDocument {
  pages: RawPage[];
  chunks: Chunk[];
  vectors: number[][];
  /** 'artigo' quando o texto é uma norma com artigos em sequência; senão 'pagina' (chunking por página/parágrafo). */
  chunking: "artigo" | "pagina";
  /** Trechos por página do mesmo documento, guardados só para comparar os dois chunkings na avaliação. */
  baseline?: { chunks: Chunk[]; vectors: number[][] };
}

export interface PrepareOptions {
  /** Também indexa o chunking por página (inativo na busca) quando o por artigo vale. */
  withBaseline?: boolean;
}

async function embedChunks(chunks: Chunk[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    vectors.push(...(await embed(chunks.slice(i, i + BATCH).map(embeddingText))));
  }
  return vectors;
}

/** Limite do PDF ou do texto extraído: vira 422 na API. */
export class PdfLimitError extends Error {}

export const MAX_TEXT_CHARS = 1_500_000;
export const EXTRACT_TIMEOUT_MS = 15_000;

/** Abre o PDF uma única vez, sem copiar o buffer (o chamador não deve reutilizá-lo depois). */
export async function openPdf(bytes: Uint8Array, timeoutMs = EXTRACT_TIMEOUT_MS): Promise<PDFDocumentProxy> {
  // isEvalSupported:false evita compilar fontes com eval/new Function; verbosity:0 silencia os avisos do pdf.js.
  const task = getDocumentProxy(bytes, { isEvalSupported: false, verbosity: 0 } as Parameters<typeof getDocumentProxy>[1]);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PdfLimitError(`A abertura do PDF passou de ${Math.round(timeoutMs / 1000)} s.`)), timeoutMs);
  });
  try {
    return await Promise.race([task, timeout]);
  } catch (error) {
    // Se o timeout venceu, o documento ainda pode abrir depois: fecha para não vazar.
    void task.then((pdf) => pdf.loadingTask.destroy()).catch(() => undefined);
    throw error;
  } finally {
    clearTimeout(timer);
  }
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
      const page = await pdf.getPage(n);
      let content;
      try {
        content = await page.getTextContent();
      } finally {
        page.cleanup();
      }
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
export async function prepareDocument(pages: RawPage[], maxChunks?: number, options: PrepareOptions = {}): Promise<PreparedDocument> {
  const byArticle = chunkNormas(pages);
  const chunking = byArticle ? "artigo" : "pagina";
  const chunks = byArticle ?? chunkDocument(pages);
  if (maxChunks !== undefined && (chunks.length === 0 || chunks.length > maxChunks)) {
    throw new ChunkLimitError(chunks.length, maxChunks);
  }
  const vectors = await embedChunks(chunks);
  if (!byArticle || !options.withBaseline) return { pages, chunks, vectors, chunking };
  const pageChunks = chunkDocument(pages);
  return { pages, chunks, vectors, chunking, baseline: { chunks: pageChunks, vectors: await embedChunks(pageChunks) } };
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
    `INSERT INTO documents (id, title, source_url, file_name, sha256, page_count, collection, session_hash, expires_at, chunking)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [doc.id, doc.title, doc.sourceUrl, doc.fileName, doc.sha256, prepared.pages.length, doc.collection, doc.sessionHash, doc.expiresAt, prepared.chunking],
  );
  for (const p of prepared.pages) {
    await client.query("INSERT INTO pages (doc_id, page, text) VALUES ($1, $2, $3)", [doc.id, p.page, p.text]);
  }
  const rows = [
    ...prepared.chunks.map((c, i) => ({ c, vector: prepared.vectors[i] as number[], chunking: prepared.chunking })),
    ...(prepared.baseline?.chunks.map((c, i) => ({ c, vector: (prepared.baseline as NonNullable<typeof prepared.baseline>).vectors[i] as number[], chunking: "pagina" as const })) ?? []),
  ];
  for (const { c, vector, chunking } of rows) {
    await client.query(
      `INSERT INTO chunks (doc_id, page, section, position, content, embedding, collection, session_hash, chunking, artigo, label, norma, is_active)
       VALUES ($1, $2, $3, $4, $5, $6::vector, $7, $8, $9, $10, $11, $12, $13)`,
      [doc.id, c.page, c.section, c.position, c.content, toVectorLiteral(vector), doc.collection, doc.sessionHash, chunking, c.norma?.artigo ?? null, c.norma?.label ?? null, c.norma ? JSON.stringify(c.norma.node) : null, chunking === prepared.chunking],
    );
  }
}
