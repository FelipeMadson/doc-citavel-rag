import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate } from "../src/lib/search";

vi.mock(import("../src/lib/search"), async (importOriginal) => ({ ...await importOriginal(), hybridSearch: vi.fn() }));
vi.mock("../src/lib/db", () => ({ getPool: vi.fn() }));

const URL_ASK = "http://localhost/api/ask";
let ipCounter = 0;

const candidate: Candidate = {
  id: 1,
  docId: "doc",
  docTitle: "Guia",
  page: 4,
  section: null,
  content: "O encarregado responde pelos dados pessoais.",
  cosine: 0.8,
  rrf: 0.03,
  ranks: { text: 1, vector: 1 },
};

function askRequest(body: BodyInit, headers: Record<string, string> = { "content-type": "application/json" }) {
  return new Request(URL_ASK, {
    method: "POST",
    body,
    headers: { "x-forwarded-for": `10.0.0.${++ipCounter}`, ...headers },
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgres://x@127.0.0.1:1/x");
  vi.stubEnv("TRUST_PROXY", "true");
  vi.stubEnv("RATE_LIMIT_MAX", "20");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  (globalThis as { __docragLimiters?: unknown }).__docragLimiters = undefined;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("POST /api/ask", () => {
  it("devolve 415 sem application/json", async () => {
    const { POST } = await import("../src/app/api/ask/route");
    expect((await POST(askRequest("{}", { "content-type": "text/plain" }))).status).toBe(415);
  });

  it("devolve 400 para JSON inválido e para pergunta curta", async () => {
    const { POST } = await import("../src/app/api/ask/route");
    expect((await POST(askRequest("{oops"))).status).toBe(400);
    expect((await POST(askRequest('{"question":"a"}'))).status).toBe(400);
  });

  it("devolve 413 para corpo grande", async () => {
    const { POST } = await import("../src/app/api/ask/route");
    const res = await POST(askRequest(JSON.stringify({ question: "x".repeat(5000) })));
    expect(res.status).toBe(413);
  });

  it("devolve 429 ao estourar a cota", async () => {
    const { POST } = await import("../src/app/api/ask/route");
    const { hybridSearch } = await import("../src/lib/search");
    vi.mocked(hybridSearch).mockResolvedValue([]);
    const headers = { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" };
    let last = 0;
    for (let i = 0; i < 25; i++) {
      last = (await POST(new Request(URL_ASK, { method: "POST", headers, body: '{"question":"quem é o encarregado?"}' })))
        .status;
    }
    expect(last).toBe(429);
  });

  it("devolve 500 sem stack nem detalhes", async () => {
    const { POST } = await import("../src/app/api/ask/route");
    const { hybridSearch } = await import("../src/lib/search");
    vi.mocked(hybridSearch).mockRejectedValue(new Error("senha=segredo\n at /src/db.ts:10"));
    const res = await POST(askRequest('{"question":"quem é o encarregado?"}'));
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toMatch(/segredo|\bat \/|stack/);
    expect(JSON.parse(text).error.code).toBe("internal_error");
  });
});

describe("GET /api/documents/[id]/pages/[page]", () => {
  async function call(id: string, page: string) {
    const { GET } = await import("../src/app/api/documents/[id]/pages/[page]/route");
    return GET(new Request("http://localhost/x", { headers: { "x-forwarded-for": `10.1.0.${++ipCounter}` } }), {
      params: Promise.resolve({ id, page }),
    });
  }

  it("devolve 400 para página não numérica ou id inválido", async () => {
    expect((await call("doc", "1e2")).status).toBe(400);
    expect((await call("doc", "-1")).status).toBe(400);
    expect((await call("DOC!", "1")).status).toBe(400);
  });

  it("devolve 404 quando a página não existe", async () => {
    const { getPool } = await import("../src/lib/db");
    vi.mocked(getPool).mockReturnValue({ query: vi.fn().mockResolvedValue({ rows: [] }) } as never);
    expect((await call("doc", "3")).status).toBe(404);
  });

  it("devolve 500 quando o banco falha", async () => {
    const { getPool } = await import("../src/lib/db");
    vi.mocked(getPool).mockReturnValue({ query: vi.fn().mockRejectedValue(new Error("boom")) } as never);
    expect((await call("doc", "3")).status).toBe(500);
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("http://localhost/", { headers });

  it("com TRUST_PROXY=false todos compartilham a cota", async () => {
    vi.stubEnv("TRUST_PROXY", "false");
    const { clientIp } = await import("../src/lib/http");
    expect(clientIp(req({ "x-forwarded-for": "1.2.3.4" }))).toBe("shared");
  });

  it("com TRUST_PROXY=true lê x-forwarded-for da direita (1 proxy confiável)", async () => {
    const { clientIp } = await import("../src/lib/http");
    expect(clientIp(req({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientIp(req({ "x-real-ip": "8.8.8.8" }))).toBe("shared");
    expect(clientIp(req({ "x-forwarded-for": "lixo" }))).toBe("shared");
  });

  describe("com TRUST_PROXY=vercel", () => {
    beforeEach(() => {
      vi.stubEnv("TRUST_PROXY", "vercel");
    });

    it("lê x-vercel-forwarded-for e ignora x-forwarded-for e x-real-ip", async () => {
      const { clientIp } = await import("../src/lib/http");
      expect(clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
      expect(clientIp(req({ "x-vercel-forwarded-for": "2001:db8::1" }))).toBe("2001:db8::1");
      expect(clientIp(req({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "6.6.6.6", "x-real-ip": "8.8.8.8" }))).toBe("203.0.113.7");
      expect(clientIp(req({ "x-forwarded-for": "6.6.6.6" }))).toBe("shared");
    });

    it("recusa valor que não é IP e usa a última entrada de uma lista", async () => {
      const { clientIp } = await import("../src/lib/http");
      expect(clientIp(req({ "x-vercel-forwarded-for": "lixo" }))).toBe("shared");
      expect(clientIp(req({}))).toBe("shared");
      expect(clientIp(req({ "x-vercel-forwarded-for": "6.6.6.6, 203.0.113.7" }))).toBe("203.0.113.7");
    });
  });

  it("rejeita TRUST_PROXY desconhecido", async () => {
    vi.stubEnv("TRUST_PROXY", "talvez");
    const { clientIp } = await import("../src/lib/http");
    expect(() => clientIp(req({}))).toThrow(/TRUST_PROXY/);
  });
});

describe("enforceGlobalUploadLimit", () => {
  it("bloqueia o teto global de uploads independentemente do IP", async () => {
    vi.stubEnv("UPLOAD_GLOBAL_PER_HOUR", "2");
    const { enforceGlobalUploadLimit, enforceRateLimit } = await import("../src/lib/http");
    expect(enforceGlobalUploadLimit()).toBeNull();
    expect(enforceGlobalUploadLimit()).toBeNull();
    const blocked = enforceGlobalUploadLimit();
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("retry-after")).toBeTruthy();
    expect(((await blocked?.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
    // O limite por IP é independente: outro IP ainda passa no balde "upload".
    const other = new Request("http://localhost/", { headers: { "x-forwarded-for": "10.0.0.250" } });
    expect(enforceRateLimit(other, "upload")).toBeNull();
  });

  it("usa 60 por hora como padrão", async () => {
    const { enforceGlobalUploadLimit } = await import("../src/lib/http");
    for (let i = 0; i < 60; i++) expect(enforceGlobalUploadLimit()).toBeNull();
    expect(enforceGlobalUploadLimit()?.status).toBe(429);
  });
});

describe("provedores LLM", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const openai = (content: string) => ok({ choices: [{ message: { content } }] });

  async function withProvider(name: "openai" | "anthropic") {
    vi.stubEnv("LLM_PROVIDER", name);
    vi.stubEnv(name === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY", "chave-falsa");
    return import("../src/lib/answer");
  }

  it("OpenAI: aceita citação válida e delimita o prompt", async () => {
    const fetchMock = vi.fn().mockResolvedValue(openai("O encarregado responde. [Guia, p. 4]"));
    vi.stubGlobal("fetch", fetchMock);
    const mod = await withProvider("openai");
    const result = await mod.composeAnswer("quem é o encarregado?", [candidate]);
    expect(result.answer).toContain("[Guia, p. 4]");
    expect(result.mode).toBe("llm");
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(sent.messages[1].content).toMatch(/<trechos>[\s\S]*<\/trechos>[\s\S]*<pergunta>/);
    expect(sent.messages[0].content).toMatch(/ignore/i);
  });

  it("Anthropic: aceita citação válida", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok({ content: [{ type: "text", text: "Sim. [Guia, p. 4]" }] })));
    const mod = await withProvider("anthropic");
    expect(mod.resolveProvider().name).toBe("anthropic");
    const result = await mod.composeAnswer("quem é o encarregado?", [candidate]);
    expect(result).toMatchObject({ grounded: true, answer: "Sim. [Guia, p. 4]", mode: "llm" });
  });

  it("rejeita citação fora das evidências e cai no modo extrativo", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openai("Inventado [Outro, p. 99]")));
    const mod = await withProvider("openai");
    const result = await mod.composeAnswer("quem é o encarregado?", [candidate]);
    expect(result.answer).not.toContain("Inventado");
    expect(result.mode).toBe("extractive");
    expect(result.answer).toContain("[Guia, p. 4]");
  });

  it("cai no modo extrativo quando o provedor falha", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 500 })));
    const mod = await withProvider("openai");
    const result = await mod.composeAnswer("quem é o encarregado?", [candidate]);
    expect(result.answer).toContain("[Guia, p. 4]");
  });

  it("reconhece a recusa mesmo com texto antes dela", async () => {
    const mod = await withProvider("openai");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openai(`Desculpe. ${mod.NOT_FOUND_MESSAGE}`)));
    const result = await mod.composeAnswer("quem é o encarregado?", [candidate]);
    expect(result).toMatchObject({ grounded: false, citations: [] });
  });

  it("citationsAreValid exige ao menos uma citação válida", async () => {
    const { citationsAreValid } = await import("../src/lib/answer");
    const cites = [{ docId: "doc", docTitle: "Guia", page: 4, snippet: "", score: 1 }];
    expect(citationsAreValid("texto sem citação", cites)).toBe(false);
    expect(citationsAreValid("a [Guia, p. 4] b [Guia, p. 5]", cites)).toBe(false);
    expect(citationsAreValid("a [p. 4]", cites)).toBe(false);
    expect(citationsAreValid("a [Guia, p. 4]", cites)).toBe(true);
  });
});
