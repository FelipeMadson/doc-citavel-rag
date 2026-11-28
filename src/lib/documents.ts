import { randomBytes } from "node:crypto";
import { getPool } from "./db";
import { insertDocument, type PreparedDocument } from "./ingest";
import { SESSION_TTL_SECONDS } from "./session";

export const COLLECTIONS = ["exemplos", "minha"] as const;
export type Collection = (typeof COLLECTIONS)[number];

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 150;
export const MAX_DOCS_PER_SESSION = 3;
export const MAX_CHUNKS = 2000;

export class QuotaError extends Error {}

export function newDocumentId(): string {
  return `u-${randomBytes(8).toString("hex")}`;
}

/** Remove documentos privados vencidos (limpeza preguiçosa a cada upload e scripts/cleanup.ts). */
export async function deleteExpired(): Promise<number> {
  const { rowCount } = await getPool().query("DELETE FROM documents WHERE expires_at IS NOT NULL AND expires_at <= now()");
  return rowCount ?? 0;
}

/** Quantos documentos não vencidos a sessão já tem. */
export async function countSessionDocuments(sessionHash: string): Promise<number> {
  const { rows } = await getPool().query<{ n: string }>(
    "SELECT count(*) AS n FROM documents WHERE session_hash = $1 AND expires_at > now()",
    [sessionHash],
  );
  return Number(rows[0]?.n ?? 0);
}

export interface NewPrivateDocument {
  id: string;
  title: string;
  fileName: string;
  sha256: string;
  sessionHash: string;
  prepared: PreparedDocument;
}

/** Grava o documento privado respeitando o limite por sessão (serializado por advisory lock). */
export async function storePrivateDocument(doc: NewPrivateDocument): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [doc.sessionHash]);
    // Confere de novo sob o lock: o pré-check da rota é só para não gastar embeddings à toa.
    const { rows } = await client.query<{ n: string }>(
      "SELECT count(*) AS n FROM documents WHERE session_hash = $1 AND expires_at > now()",
      [doc.sessionHash],
    );
    if (Number(rows[0]?.n ?? 0) >= MAX_DOCS_PER_SESSION) throw new QuotaError();
    await insertDocument(
      client,
      {
        id: doc.id,
        title: doc.title,
        sourceUrl: null,
        fileName: doc.fileName,
        sha256: doc.sha256,
        collection: "minha",
        sessionHash: doc.sessionHash,
        expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000),
      },
      doc.prepared,
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export interface DocumentRow {
  id: string;
  title: string;
  sourceUrl: string | null;
  pageCount: number;
  chunkCount: number;
  expiresAt: string | null;
}

export async function listDocuments(collection: Collection, sessionHash: string | null): Promise<DocumentRow[]> {
  if (collection === "minha" && !sessionHash) return [];
  const { rows } = await getPool().query<DocumentRow>(
    `SELECT d.id, d.title, d.source_url AS "sourceUrl", d.page_count AS "pageCount",
            (SELECT count(*)::int FROM chunks c WHERE c.doc_id = d.id) AS "chunkCount",
            d.expires_at AS "expiresAt"
       FROM documents d
      WHERE d.collection = $1
        AND ($1 = 'exemplos' OR (d.session_hash = $2 AND d.expires_at > now()))
      ORDER BY d.title, d.id`,
    [collection, sessionHash],
  );
  return rows;
}

/** Apaga só se o documento for privado, não vencido e da própria sessão. */
export async function deleteOwnDocument(id: string, sessionHash: string | null): Promise<boolean> {
  if (!sessionHash) return false;
  const { rowCount } = await getPool().query(
    "DELETE FROM documents WHERE id = $1 AND collection = 'minha' AND session_hash = $2 AND expires_at > now()",
    [id, sessionHash],
  );
  return (rowCount ?? 0) > 0;
}
