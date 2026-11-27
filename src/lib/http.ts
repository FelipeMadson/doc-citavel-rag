import { NextResponse } from "next/server";
import { getEnv } from "./env";
import { RateLimiter } from "./rate-limit";

export type ErrorCode = "invalid_request" | "not_found" | "rate_limited" | "payload_too_large" | "internal_error";

export function apiError(status: number, code: ErrorCode, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

/** Erros inesperados nunca expõem stack nem detalhes internos. */
export function internalError(error: unknown) {
  console.error("Erro interno:", error instanceof Error ? error.message : "desconhecido");
  return apiError(500, "internal_error", "Erro interno. Tente novamente em instantes.");
}

const globalForLimiter = globalThis as unknown as { __docragLimiter?: RateLimiter };

function limiter(): RateLimiter {
  if (!globalForLimiter.__docragLimiter) {
    const env = getEnv();
    globalForLimiter.__docragLimiter = new RateLimiter(env.RATE_LIMIT_MAX, env.RATE_LIMIT_WINDOW_SECONDS * 1000);
  }
  return globalForLimiter.__docragLimiter;
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "local";
}

/** Devolve uma resposta 429 quando o IP estourou o limite; senão, null. */
export function enforceRateLimit(request: Request) {
  const result = limiter().check(clientIp(request));
  if (result.allowed) return null;
  return apiError(429, "rate_limited", "Muitas requisições. Aguarde um pouco.", {
    "retry-after": String(result.retryAfterSeconds),
  });
}

export const MAX_BODY_BYTES = 4096;
