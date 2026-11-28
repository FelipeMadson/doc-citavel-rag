import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { apiError, enforceRateLimit, internalError } from "@/lib/http";
import { sessionHashFrom } from "@/lib/session";
import { docIdSchema, pageParamSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string; page: string }> }) {
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const params = await context.params;
    const id = docIdSchema.safeParse(params.id);
    const page = pageParamSchema.safeParse(params.page);
    if (!id.success || !page.success) {
      const message = (!id.success ? id.error : page.error!).issues[0]?.message ?? "Parâmetros inválidos.";
      return apiError(400, "invalid_request", message);
    }

    const { rows } = await getPool().query(
      `SELECT p.doc_id AS "docId", d.title AS "docTitle", p.page, d.page_count AS "pageCount", p.text
         FROM pages p
         JOIN documents d ON d.id = p.doc_id
        WHERE p.doc_id = $1 AND p.page = $2
          AND (d.collection = 'exemplos' OR (d.session_hash = $3 AND d.expires_at > now()))`,
      [id.data, page.data, sessionHashFrom(request)],
    );
    if (rows.length === 0) return apiError(404, "not_found", "Página ou documento não encontrado.");
    return NextResponse.json(rows[0]);
  } catch (error) {
    return internalError(error);
  }
}
