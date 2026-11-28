import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getEnv } from "./env";
import { RateLimiter } from "./rate-limit";

export type ErrorCode = "invalid_request" | "not_found" | "rate_limited" | "payload_too_large" | "unsupported_media_type" | "internal_error";

export function apiError(status: number, code: ErrorCode, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

/** Erros inesperados nunca expõem stack nem detalhes internos. */
export function internalError(error: unknown) {
  console.error("Erro interno:", error instanceof Error ? error.message : "desconhecido");
  return apiError(500, "internal_error", "Erro interno. Tente novamente em instantes.");
}

const globalForLimiter = globalThis as unknown as { __docragLimiters?: Record<"ask" | "read", RateLimiter> };

function limiter(kind: "ask" | "read"): RateLimiter {
  if (!globalForLimiter.__docragLimiters) {
    const env = getEnv();
    const windowMs = env.RATE_LIMIT_WINDOW_SECONDS * 1000;
    globalForLimiter.__docragLimiters = {
      ask: new RateLimiter(env.RATE_LIMIT_MAX, windowMs),
      read: new RateLimiter(env.RATE_LIMIT_MAX * 3, windowMs),
    };
  }
  return globalForLimiter.__docragLimiters[kind];
}

export function clientIp(request: Request): string {
  if (getEnv().TRUST_PROXY !== "true") return "shared";
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim();
  return ip && isIP(ip) ? ip : "shared";
}

/** Devolve uma resposta 429 quando o IP estourou o limite; senão, null. */
export function enforceRateLimit(request: Request, kind: "ask" | "read" = "read") {
  const result = limiter(kind).check(clientIp(request));
  if (result.allowed) return null;
  return apiError(429, "rate_limited", "Muitas requisições. Aguarde um pouco.", {
    "retry-after": String(result.retryAfterSeconds),
  });
}

export const MAX_BODY_BYTES = 4096;

export async function readLimitedBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";

  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, size));
      if (size + value.byteLength > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}
