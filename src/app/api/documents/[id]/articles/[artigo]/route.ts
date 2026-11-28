import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { apiError, enforceRateLimit, internalError } from "@/lib/http";
import type { NormaNode } from "@/lib/normas/parser";
import { sessionHashFrom } from "@/lib/session";
import { articleParamSchema, docIdSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Row {
  docId: string;
  docTitle: string;
  page: number;
  section: string | null;
  label: string;
  norma: NormaNode;
}

export async function GET(request: Request, context: { params: Promise<{ id: string; artigo: string }> }) {
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const params = await context.params;
    const id = docIdSchema.safeParse(params.id);
    const artigo = articleParamSchema.safeParse(params.artigo);
    if (!id.success || !artigo.success) {
      const message = (!id.success ? id.error : artigo.error!).issues[0]?.message ?? "Parâmetros inválidos.";
      return apiError(400, "invalid_request", message);
    }

    // Artigo longo vira vários trechos (grupos de subunidades); a árvore é remontada na ordem em que foram gravados.
    const { rows } = await getPool().query<Row>(
      `SELECT c.doc_id AS "docId", d.title AS "docTitle", c.page, c.section, c.label, c.norma
         FROM chunks c
         JOIN documents d ON d.id = c.doc_id
        WHERE c.doc_id = $1 AND c.artigo = $2 AND c.chunking = 'artigo' AND c.norma IS NOT NULL
          AND (d.collection = 'exemplos' OR (d.session_hash = $3 AND d.expires_at > now()))
        ORDER BY c.position`,
      [id.data, artigo.data, sessionHashFrom(request)],
    );
    const [first, ...rest] = rows;
    if (!first) return apiError(404, "not_found", "Artigo ou documento não encontrado.");

    const node: NormaNode = { ...first.norma, children: [...first.norma.children] };
    for (const part of rest) {
      node.children.push(...part.norma.children);
      node.pageEnd = Math.max(node.pageEnd, part.norma.pageEnd);
    }
    return NextResponse.json({
      docId: first.docId,
      docTitle: first.docTitle,
      artigo: artigo.data,
      label: first.norma.label,
      path: first.section,
      page: first.norma.pageStart,
      pageEnd: node.pageEnd,
      node,
    });
  } catch (error) {
    return internalError(error);
  }
}
