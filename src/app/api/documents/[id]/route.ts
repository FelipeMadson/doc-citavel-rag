import { NextResponse } from "next/server";
import { deleteOwnDocument } from "@/lib/documents";
import { apiError, enforceRateLimit, enforceSameOrigin, internalError } from "@/lib/http";
import { sessionHashFrom } from "@/lib/session";
import { docIdSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const foreign = enforceSameOrigin(request);
  if (foreign) return foreign;
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const id = docIdSchema.safeParse((await context.params).id);
    if (!id.success) return apiError(400, "invalid_request", id.error.issues[0]?.message ?? "id de documento inválido");
    // 404 também para documento de outra sessão ou da coleção de exemplos: não revela que existe.
    if (!(await deleteOwnDocument(id.data, sessionHashFrom(request)))) {
      return apiError(404, "not_found", "Documento não encontrado.");
    }
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return internalError(error);
  }
}
