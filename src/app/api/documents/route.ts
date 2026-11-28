import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import {
  deleteExpired,
  listDocuments,
  MAX_CHUNKS,
  MAX_PAGES,
  MAX_UPLOAD_BYTES,
  newDocumentId,
  QuotaError,
  storePrivateDocument,
} from "@/lib/documents";
import { apiError, enforceRateLimit, internalError, readBodyUpTo } from "@/lib/http";
import { countPages, extractPages, prepareDocument } from "@/lib/ingest";
import { hashToken, newSessionToken, sessionCookie, sessionHashFrom } from "@/lib/session";
import { collectionQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const limited = enforceRateLimit(request);
  if (limited) return limited;

  try {
    const collection = collectionQuerySchema.safeParse(new URL(request.url).searchParams.get("collection") ?? undefined);
    if (!collection.success) return apiError(400, "invalid_request", collection.error.issues[0]?.message ?? "Coleção inválida.");
    const documents = await listDocuments(collection.data, sessionHashFrom(request));
    return NextResponse.json({ documents });
  } catch (error) {
    return internalError(error);
  }
}

const MAX_TITLE_CHARS = 120;
const MULTIPART_OVERHEAD = 64 * 1024;

function cleanTitle(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS);
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "upload");
  if (limited) return limited;

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return apiError(415, "unsupported_media_type", "Envie o arquivo como multipart/form-data, no campo file.");
  }

  try {
    const body = await readBodyUpTo(request, MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD);
    if (body === null) return apiError(413, "payload_too_large", "O arquivo excede o limite de 10 MB.");

    let form: FormData;
    try {
      form = await new Response(body as BodyInit, { headers: { "content-type": contentType } }).formData();
    } catch {
      return apiError(400, "invalid_request", "Corpo multipart inválido.");
    }

    const file = form.get("file");
    if (!(file instanceof File)) return apiError(400, "invalid_request", "Envie o PDF no campo file.");
    if (file.size === 0) return apiError(400, "invalid_request", "O arquivo está vazio.");
    if (file.size > MAX_UPLOAD_BYTES) return apiError(413, "payload_too_large", "O arquivo excede o limite de 10 MB.");

    const rawTitle = form.get("title");
    if (rawTitle !== null && typeof rawTitle !== "string") return apiError(400, "invalid_request", "title deve ser texto.");

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder("latin1").decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return apiError(415, "unsupported_media_type", "O arquivo não é um PDF válido.");
    }

    // Sessão: reaproveita o cookie válido ou cria uma nova.
    let sessionHash = sessionHashFrom(request);
    let newToken: string | null = null;
    if (!sessionHash) {
      newToken = newSessionToken();
      sessionHash = hashToken(newToken);
    }

    await deleteExpired();

    let pageCount: number;
    try {
      pageCount = await countPages(bytes);
    } catch {
      return apiError(422, "unprocessable", "Não foi possível ler o PDF. Ele pode estar corrompido ou protegido por senha.");
    }
    if (pageCount > MAX_PAGES) {
      return apiError(422, "unprocessable", `O PDF tem ${pageCount} páginas; o limite é ${MAX_PAGES}.`);
    }

    const pages = await extractPages(bytes);
    if (!pages.some((p) => p.text.replace(/\s/g, "").length >= 20)) {
      return apiError(422, "unprocessable", "Não encontrei texto no PDF. Arquivos escaneados (só imagem) não são suportados.");
    }

    const prepared = await prepareDocument(pages);
    if (prepared.chunks.length === 0 || prepared.chunks.length > MAX_CHUNKS) {
      return apiError(422, "unprocessable", `O PDF gerou ${prepared.chunks.length} trechos; o limite é ${MAX_CHUNKS}.`);
    }

    const id = newDocumentId();
    const title = cleanTitle(rawTitle ?? "") || cleanTitle(file.name.replace(/\.pdf$/i, "")) || "Documento sem título";
    try {
      await storePrivateDocument({
        id,
        title,
        fileName: cleanTitle(file.name) || "documento.pdf",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        sessionHash,
        prepared,
      });
    } catch (error) {
      if (error instanceof QuotaError) {
        return apiError(429, "quota_exceeded", "Limite de 3 documentos por sessão. Apague um para enviar outro.");
      }
      throw error;
    }

    const response = NextResponse.json({ id, title, pageCount: pages.length, chunkCount: prepared.chunks.length }, { status: 201 });
    if (newToken) response.headers.append("set-cookie", sessionCookie(newToken));
    return response;
  } catch (error) {
    return internalError(error);
  }
}
