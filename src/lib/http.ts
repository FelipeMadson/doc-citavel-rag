import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getEnv } from "./env";
import { RateLimiter } from "./rate-limit";

export type ErrorCode = "invalid_request" | "not_found" | "rate_limited" | "payload_too_large" | "unsupported_media_type" | "unprocessable" | "forbidden" | "quota_exceeded" | "internal_error";

export function apiError(status: number, code: ErrorCode, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

/** Erros inesperados nunca expõem stack nem detalhes internos. */
export function internalError(error: unknown) {
  console.error("Erro interno:", error instanceof Error ? error.message : "desconhecido");
  return apiError(500, "internal_error", "Erro interno. Tente novamente em instantes.");
}

const globalForLimiter = globalThis as unknown as { __docragLimiters?: Record<"ask" | "read" | "upload" | "uploadGlobal", RateLimiter> };

function limiter(kind: "ask" | "read" | "upload" | "uploadGlobal"): RateLimiter {
  if (!globalForLimiter.__docragLimiters) {
    const env = getEnv();
    const windowMs = env.RATE_LIMIT_WINDOW_SECONDS * 1000;
    globalForLimiter.__docragLimiters = {
      ask: new RateLimiter(env.RATE_LIMIT_MAX, windowMs),
      read: new RateLimiter(env.RATE_LIMIT_MAX * 3, windowMs),
      upload: new RateLimiter(env.UPLOAD_RATE_LIMIT_MAX, 3_600_000),
      uploadGlobal: new RateLimiter(env.UPLOAD_GLOBAL_PER_HOUR, 3_600_000),
    };
  }
  return globalForLimiter.__docragLimiters[kind];
}

export function clientIp(request: Request): string {
  const { TRUST_PROXY, TRUSTED_PROXY_HOPS } = getEnv();
  if (TRUST_PROXY === "false") return "shared";
  if (TRUST_PROXY === "vercel") {
    // x-vercel-forwarded-for é definido pela própria Vercel (igual ao X-Forwarded-For dela, que não repassa IPs externos).
    // Só vale quando o app roda atrás da Vercel; fora dela o cliente forja o cabeçalho. Em caso de lista, usa a última entrada.
    const parts = (request.headers.get("x-vercel-forwarded-for") ?? "").split(",").map((p) => p.trim());
    const ip = parts[parts.length - 1];
    return ip && isIP(ip) ? ip : "shared";
  }
  // X-Forwarded-For lido da direita: o cliente controla o início da lista, e só as últimas
  // TRUSTED_PROXY_HOPS entradas vêm de proxies seus. X-Real-IP não é usado (o cliente pode forjá-lo).
  const parts = (request.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim());
  const ip = parts[parts.length - TRUSTED_PROXY_HOPS];
  return ip && isIP(ip) ? ip : "shared";
}

/**
 * Bloqueia POST/DELETE vindos de outra origem (CSRF). Chamadas sem Origin nem Sec-Fetch-Site
 * (curl, scripts) passam: o cookie de sessão é SameSite=Lax e não vai em requisições cross-site.
 */
export function enforceSameOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return apiError(403, "forbidden", "Requisição de outra origem não é permitida.");
  }
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("host") ?? new URL(request.url).host;
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      /* Origin inválida: recusa abaixo */
    }
    if (originHost !== host) return apiError(403, "forbidden", "Requisição de outra origem não é permitida.");
  }
  return null;
}

/** Devolve uma resposta 429 quando o IP estourou o limite; senão, null. */
export function enforceRateLimit(request: Request, kind: "ask" | "read" | "upload" = "read") {
  const result = limiter(kind).check(clientIp(request));
  if (result.allowed) return null;
  return apiError(429, "rate_limited", kind === "upload" ? "Limite de envios atingido. Tente novamente mais tarde." : "Muitas requisições. Aguarde um pouco.", {
    "retry-after": String(result.retryAfterSeconds),
  });
}

/**
 * Teto global de uploads por janela, além do limite por IP. Chame depois das validações baratas
 * (arquivo, cabeçalho %PDF) e antes do trabalho caro, para que requisições inválidas não gastem a cota.
 */
export function enforceGlobalUploadLimit() {
  const result = limiter("uploadGlobal").check("global");
  if (result.allowed) return null;
  return apiError(429, "rate_limited", "Muitos envios no momento. Tente novamente mais tarde.", {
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

/** Lê o corpo inteiro até `limit` bytes; null quando excede (sem manter o excedente na memória). */
export async function readBodyUpTo(request: Request, limit: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
