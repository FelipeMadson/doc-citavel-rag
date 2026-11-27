import { NextResponse } from "next/server";
import { composeAnswer } from "@/lib/answer";
import { apiError, enforceRateLimit, internalError, MAX_BODY_BYTES } from "@/lib/http";
import { hybridSearch } from "@/lib/search";
import { askBodySchema, normalizeQuestion } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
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

    const question = normalizeQuestion(parsed.data.question);
    const candidates = await hybridSearch(question);
    return NextResponse.json(await composeAnswer(question, candidates));
  } catch (error) {
    return internalError(error);
  }
}
