import { expect, it } from "vitest";
import { MAX_BODY_BYTES, readLimitedBody } from "../src/lib/http";
import { RateLimiter } from "../src/lib/rate-limit";
import { askBodySchema } from "../src/lib/validation";

it("rejeita uma pergunta vazia depois da normalizacao", () => {
  expect(askBodySchema.safeParse({ question: "\u0001\u0002\u0003" }).success).toBe(false);
});

it("limita um corpo sem Content-Length e preserva UTF-8", async () => {
  const url = "http://localhost/api/ask";
  const body = new Blob([new Uint8Array(MAX_BODY_BYTES + 1)]);
  const oversized = new Request(url, { method: "POST", body });
  expect(oversized.headers.has("content-length")).toBe(false);
  expect(await readLimitedBody(oversized)).toBeNull();
  const question = '{"question":"revis\u00e3o"}';
  expect(await readLimitedBody(new Request(url, { method: "POST", body: question }))).toBe(question);
});

it("mantem o teto de entradas sem descartar um limite ativo", () => {
  let now = 0;
  const limiter = new RateLimiter(1, 1000, () => now, 1);
  expect(limiter.check("first").allowed).toBe(true);
  expect(limiter.check("second").allowed).toBe(false);
  expect(limiter.check("first").allowed).toBe(false);
  now = 1000;
  expect(limiter.check("second").allowed).toBe(true);
});
