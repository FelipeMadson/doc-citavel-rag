import { NextResponse } from "next/server";
import { composeAnswer } from "@/lib/answer";
import { apiError, enforceRateLimit, internalError, readLimitedBody } from "@/lib/http";
import { hybridSearch } from "@/lib/search";
import { sessionHashFrom } from "@/lib/session";
import { askBodySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "ask");
  if (limited) return limited;

  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return apiError(415, "unsupported_media_type", "Use Content-Type: application/json.");
  }

  try {
    const raw = await readLimitedBody(request);
    if (raw === null) {
      return apiError(413, "payload_too_large", "Corpo da requisição grande demais.");
    }

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return apiError(400, "invalid_request", "O corpo deve ser um JSON válido.");
    }

    const parsed = askBodySchema.safeParse(json);
    if (!parsed.success) {
      return apiError(400, "invalid_request", parsed.error.issues[0]?.message ?? "Requisição inválida.");
    }

    const question = parsed.data.question;
    const candidates = await hybridSearch(question, { collection: parsed.data.collection, sessionHash: sessionHashFrom(request), docId: parsed.data.docId });
    return NextResponse.json(await composeAnswer(question, candidates));
  } catch (error) {
    return internalError(error);
  }
}
