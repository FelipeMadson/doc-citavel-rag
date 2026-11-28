import { createHash, randomBytes } from "node:crypto";
import { getEnv } from "./env";

export const SESSION_COOKIE = "docrag_session";
export const SESSION_TTL_SECONDS = 24 * 60 * 60;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** O banco guarda apenas o sha256 do token; o token em si só existe no cookie do visitante. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readToken(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const value = rest.join("=");
      return TOKEN_PATTERN.test(value) ? value : null;
    }
  }
  return null;
}

/** Hash da sessão do cookie, ou null quando não há cookie válido. */
export function sessionHashFrom(request: Request): string | null {
  const token = readToken(request);
  return token ? hashToken(token) : null;
}

export function sessionCookie(token: string): string {
  const env = getEnv();
  const secure = env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : process.env.NODE_ENV === "production";
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}
