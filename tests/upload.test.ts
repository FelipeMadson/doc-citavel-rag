import "dotenv/config";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimiter } from "../src/lib/rate-limit";
import { buildPdf } from "./helpers/pdf";

// Embedding determinístico (bag-of-words por hash) para não depender do modelo nos testes de rota.
vi.mock("../src/lib/embeddings", () => {
  const embedOne = (text: string): number[] => {
    const v = new Array<number>(384).fill(0);
    for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 384;
      v[h] = (v[h] ?? 0) + 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  return { embed: async (texts: string[]) => texts.map(embedOne), embedOne: async (t: string) => embedOne(t) };
});

async function databaseAvailable(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    await client.query("SELECT collection, expires_at FROM documents LIMIT 1");
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const available = await databaseAvailable();
const URL_DOCS = "http://localhost/api/documents";
let ipCounter = 0;
const createdSessions = new Set<string>();

const BIBLIOTECA = buildPdf([
  ["REGULAMENTO DA BIBLIOTECA DO CAMPUS ALFA", "Art. 1 O prazo de emprestimo de livros e de quatorze dias corridos."],
  ["Art. 2 A renovacao pode ser feita duas vezes, desde que nao haja reserva.", "Art. 3 O atraso gera multa de dois reais por dia."],
]);
const LABORATORIO = buildPdf([
  ["NORMAS DO LABORATORIO QUIMICO ZETA", "Art. 1 Jaleco e oculos de protecao sao obrigatorios dentro do laboratorio."],
]);

function ip(): string {
  return `10.1.0.${++ipCounter}`;
}

function upload(file: Uint8Array | Buffer, opts: { cookie?: string; title?: string; name?: string; ip?: string; field?: string } = {}) {
  const form = new FormData();
  form.set(opts.field ?? "file", new File([new Uint8Array(file)], opts.name ?? "regras.pdf", { type: "application/pdf" }));
  if (opts.title !== undefined) form.set("title", opts.title);
  return new Request(URL_DOCS, {
    method: "POST",
    body: form,
    headers: { "x-forwarded-for": opts.ip ?? ip(), ...(opts.cookie ? { cookie: opts.cookie } : {}) },
  });
}

function withCookie(url: string, cookie: string | undefined, init: RequestInit = {}) {
  return new Request(url, { ...init, headers: { "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) } });
}

function cookieOf(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  return header.split(";")[0] ?? "";
}

async function routes() {
  const [docs, one, page, ask] = await Promise.all([
    import("../src/app/api/documents/route"),
    import("../src/app/api/documents/[id]/route"),
    import("../src/app/api/documents/[id]/pages/[page]/route"),
    import("../src/app/api/ask/route"),
  ]);
  return { docs, one, page, ask };
}

async function uploadAs(pdf: Buffer, cookie?: string, title?: string) {
  const { docs } = await routes();
  const res = await docs.POST(upload(pdf, { cookie, title }));
  const body = (await res.json()) as { id: string; pageCount: number; chunkCount: number; title: string };
  const sessionCookie = cookie ?? cookieOf(res);
  const token = sessionCookie.split("=")[1];
  if (token) {
    const { hashToken } = await import("../src/lib/session");
    createdSessions.add(hashToken(token));
  }
  return { res, body, cookie: sessionCookie };
}

async function ask(question: string, collection: string, cookie?: string) {
  const { ask: route } = await routes();
  return route.POST(
    new Request("http://localhost/api/ask", {
      method: "POST",
      body: JSON.stringify({ question, collection }),
      headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) },
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("TRUST_PROXY", "true");
  vi.stubEnv("RATE_LIMIT_MAX", "1000");
  vi.stubEnv("MIN_COSINE", "0.2");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  (globalThis as { __docragLimiters?: unknown }).__docragLimiters = undefined;
});

afterAll(async () => {
  if (!available) return;
  const { getPool, closePool } = await import("../src/lib/db");
  if (createdSessions.size > 0) {
    await getPool().query("DELETE FROM documents WHERE session_hash = ANY($1)", [[...createdSessions]]);
  }
  await closePool();
});

describe.skipIf(!available)("POST /api/documents", () => {
  it("aceita um PDF de texto, cria a sessão e responde 201", async () => {
    const { res, body } = await uploadAs(BIBLIOTECA, undefined, "Biblioteca Alfa");
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ title: "Biblioteca Alfa", pageCount: 2 });
    expect(body.chunkCount).toBeGreaterThan(0);
    expect(body.id).toMatch(/^u-[0-9a-f]{16}$/);

    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^docrag_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Secure"); // fora de produção
  });

  it("guarda só o sha256 do token e usa o nome do arquivo como título padrão", async () => {
    const { body, cookie } = await uploadAs(BIBLIOTECA);
    expect(body.title).toBe("regras");
    const { getPool } = await import("../src/lib/db");
    const { hashToken } = await import("../src/lib/session");
    const token = cookie.split("=")[1] as string;
    const { rows } = await getPool().query("SELECT session_hash, collection, expires_at FROM documents WHERE id = $1", [body.id]);
    expect(rows[0].session_hash).toBe(hashToken(token));
    expect(rows[0].session_hash).not.toContain(token);
    expect(rows[0].collection).toBe("minha");
    const hours = (new Date(rows[0].expires_at).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
  });

  it("marca o cookie como Secure em produção", async () => {
    vi.stubEnv("COOKIE_SECURE", "true");
    vi.resetModules();
    const { sessionCookie } = await import("../src/lib/session");
    expect(sessionCookie("x".repeat(43))).toContain("Secure");
  });

  it("rejeita requisição sem multipart (415), sem campo file (400) e arquivo vazio (400)", async () => {
    const { docs } = await routes();
    const json = new Request(URL_DOCS, { method: "POST", body: "{}", headers: { "content-type": "application/json", "x-forwarded-for": ip() } });
    expect((await docs.POST(json)).status).toBe(415);

    const noFile = await docs.POST(upload(BIBLIOTECA, { field: "outro" }));
    expect(noFile.status).toBe(400);
    expect(((await noFile.json()) as { error: { message: string } }).error.message).toContain("campo file");

    expect((await docs.POST(upload(Buffer.alloc(0)))).status).toBe(400);
  });

  it("rejeita arquivo que não começa com %PDF- (415)", async () => {
    const { docs } = await routes();
    const res = await docs.POST(upload(Buffer.from("MZ\x90\x00 isto é um executável, não um PDF")));
    expect(res.status).toBe(415);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/PDF/);
  });

  it("rejeita arquivo maior que 10 MB (413)", async () => {
    const { docs } = await routes();
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024 + 1, 0x20)]);
    expect((await docs.POST(upload(big))).status).toBe(413);
  });

  it("rejeita PDF com mais de 150 páginas (422)", async () => {
    const { docs } = await routes();
    const res = await docs.POST(upload(buildPdf(Array.from({ length: 151 }, (_, i) => [`pagina ${i + 1}`]))));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("150");
  });

  it("aceita exatamente 150 páginas", async () => {
    const { res, body } = await uploadAs(buildPdf(Array.from({ length: 150 }, (_, i) => [`Art. ${i + 1} Texto da pagina numero ${i + 1} do regulamento limite.`])));
    expect(res.status).toBe(201);
    expect(body.pageCount).toBe(150);
  });

  it("rejeita PDF sem texto extraível, como um escaneado (422)", async () => {
    const { docs } = await routes();
    const res = await docs.POST(upload(buildPdf([[], []])));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/escaneados/);
  });

  it("rejeita PDF corrompido (422)", async () => {
    const { docs } = await routes();
    expect((await docs.POST(upload(Buffer.from("%PDF-1.4\nlixo sem estrutura nenhuma")))).status).toBe(422);
  });

  it("limita a 3 documentos por sessão (429) e libera vaga ao apagar", async () => {
    const first = await uploadAs(BIBLIOTECA);
    expect(first.res.status).toBe(201);
    expect((await uploadAs(LABORATORIO, first.cookie)).res.status).toBe(201);
    expect((await uploadAs(BIBLIOTECA, first.cookie)).res.status).toBe(201);

    const fourth = await uploadAs(LABORATORIO, first.cookie);
    expect(fourth.res.status).toBe(429);
    expect((fourth.body as unknown as { error: { message: string } }).error.message).toContain("3 documentos");

    const { one } = await routes();
    const del = await one.DELETE(withCookie(`${URL_DOCS}/${first.body.id}`, first.cookie, { method: "DELETE" }), {
      params: Promise.resolve({ id: first.body.id }),
    });
    expect(del.status).toBe(204);
    expect((await uploadAs(LABORATORIO, first.cookie)).res.status).toBe(201);
  });

  it("limita a 5 uploads por hora por IP (429 com Retry-After)", async () => {
    const { docs } = await routes();
    const fixed = "10.9.9.9";
    for (let i = 0; i < 5; i++) {
      const res = await docs.POST(upload(buildPdf([[]]), { ip: fixed })); // 422, mas conta no limite
      expect(res.status).toBe(422);
    }
    const sixth = await docs.POST(upload(BIBLIOTECA, { ip: fixed }));
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("retry-after")).toBeTruthy();
  });

  it("aplica o teto global de uploads mesmo trocando de IP e sem cookie", async () => {
    const { docs } = await routes();
    // Cria os limiters (GET de leitura) e troca só o teto global, sem mexer no env em cache; o beforeEach limpa depois.
    await docs.GET(new Request(URL_DOCS, { headers: { "x-forwarded-for": ip() } }));
    const limiters = (globalThis as unknown as { __docragLimiters: Record<string, RateLimiter> }).__docragLimiters;
    limiters.uploadGlobal = new RateLimiter(2, 3_600_000);
    for (let i = 0; i < 2; i++) {
      const res = await docs.POST(upload(buildPdf([[]]))); // IP novo e sem cookie; 422, mas conta no teto
      expect(res.status).toBe(422);
    }
    const third = await docs.POST(upload(BIBLIOTECA));
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBeTruthy();
    expect(((await third.json()) as { error: { code: string } }).error.code).toBe("rate_limited");
  });
});

describe.skipIf(!available)("isolamento entre sessões", () => {
  it("uma sessão não lista, não lê, não busca e não apaga o documento da outra", async () => {
    const a = await uploadAs(BIBLIOTECA, undefined, "Biblioteca Alfa");
    const b = await uploadAs(LABORATORIO, undefined, "Laboratório Zeta");
    expect(a.cookie).not.toBe(b.cookie);
    const { docs, one, page } = await routes();

    // listagem
    const listA = (await (await docs.GET(withCookie(`${URL_DOCS}?collection=minha`, a.cookie))).json()) as { documents: { id: string }[] };
    const listB = (await (await docs.GET(withCookie(`${URL_DOCS}?collection=minha`, b.cookie))).json()) as { documents: { id: string }[] };
    expect(listA.documents.map((d) => d.id)).toEqual([a.body.id]);
    expect(listB.documents.map((d) => d.id)).toEqual([b.body.id]);
    const noCookie = (await (await docs.GET(withCookie(`${URL_DOCS}?collection=minha`, undefined))).json()) as { documents: unknown[] };
    expect(noCookie.documents).toEqual([]);

    // leitura de página
    const params = (id: string) => ({ params: Promise.resolve({ id, page: "1" }) });
    const own = await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, a.cookie), params(a.body.id));
    expect(own.status).toBe(200);
    expect(((await own.json()) as { text: string }).text).toContain("BIBLIOTECA");
    expect((await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, b.cookie), params(a.body.id))).status).toBe(404);
    expect((await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, undefined), params(a.body.id))).status).toBe(404);

    // busca: B pergunta sobre o assunto de A e não recebe nada de A
    const question = "Qual o prazo de emprestimo de livros da biblioteca?";
    const asA = (await (await ask(question, "minha", a.cookie)).json()) as { grounded: boolean; citations: { docId: string }[] };
    expect(asA.grounded).toBe(true);
    expect(asA.citations.every((c) => c.docId === a.body.id)).toBe(true);
    const asB = (await (await ask(question, "minha", b.cookie)).json()) as { grounded: boolean; citations: unknown[] };
    expect(asB.citations.every((c) => (c as { docId: string }).docId === b.body.id)).toBe(true);
    const anon = (await (await ask(question, "minha")).json()) as { grounded: boolean; citations: unknown[] };
    expect(anon).toMatchObject({ grounded: false, citations: [] });

    // a coleção exemplos nunca devolve documento privado
    const pub = (await (await ask(question, "exemplos", a.cookie)).json()) as { citations: { docId: string }[] };
    expect(pub.citations.some((c) => c.docId === a.body.id)).toBe(false);

    // exclusão
    const del = (cookie: string | undefined) =>
      one.DELETE(withCookie(`${URL_DOCS}/${a.body.id}`, cookie, { method: "DELETE" }), { params: Promise.resolve({ id: a.body.id }) });
    expect((await del(b.cookie)).status).toBe(404);
    expect((await del(undefined)).status).toBe(404);
    expect((await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, a.cookie), params(a.body.id))).status).toBe(200);
    expect((await del(a.cookie)).status).toBe(204);
    expect((await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, a.cookie), params(a.body.id))).status).toBe(404);
  });

  it("a coleção exemplos é somente leitura: nenhuma sessão apaga seus documentos", async () => {
    const { getPool } = await import("../src/lib/db");
    const { rows } = await getPool().query<{ id: string }>("SELECT id FROM documents WHERE collection = 'exemplos' LIMIT 1");
    const exemplo = rows[0]?.id;
    if (!exemplo) return; // banco sem corpus
    const a = await uploadAs(BIBLIOTECA);
    const { one } = await routes();
    const res = await one.DELETE(withCookie(`${URL_DOCS}/${exemplo}`, a.cookie, { method: "DELETE" }), { params: Promise.resolve({ id: exemplo }) });
    expect(res.status).toBe(404);
    const still = await getPool().query("SELECT 1 FROM documents WHERE id = $1", [exemplo]);
    expect(still.rowCount).toBe(1);
  });

  it("GET /api/documents valida collection e lista exemplos por padrão", async () => {
    const { docs } = await routes();
    expect((await docs.GET(withCookie(`${URL_DOCS}?collection=outra`, undefined))).status).toBe(400);
    const def = (await (await docs.GET(withCookie(URL_DOCS, undefined))).json()) as { documents: { id: string }[] };
    expect(def.documents.every((d) => !d.id.startsWith("u-"))).toBe(true);
  });

  it("POST /api/ask rejeita collection inválida", async () => {
    expect((await ask("pergunta valida aqui", "qualquer")).status).toBe(400);
  });
});

describe.skipIf(!available)("expiração", () => {
  it("documento vencido some da lista, da leitura e da busca, e a limpeza o remove", async () => {
    const a = await uploadAs(BIBLIOTECA);
    const { getPool } = await import("../src/lib/db");
    const { deleteExpired } = await import("../src/lib/documents");
    const { docs, page } = await routes();
    await getPool().query("UPDATE documents SET expires_at = now() - interval '1 minute' WHERE id = $1", [a.body.id]);

    const list = (await (await docs.GET(withCookie(`${URL_DOCS}?collection=minha`, a.cookie))).json()) as { documents: unknown[] };
    expect(list.documents).toEqual([]);
    const res = await page.GET(withCookie(`${URL_DOCS}/${a.body.id}/pages/1`, a.cookie), { params: Promise.resolve({ id: a.body.id, page: "1" }) });
    expect(res.status).toBe(404);
    const found = (await (await ask("Qual o prazo de emprestimo de livros da biblioteca?", "minha", a.cookie)).json()) as { grounded: boolean };
    expect(found.grounded).toBe(false);

    expect(await deleteExpired()).toBeGreaterThanOrEqual(1);
    const left = await getPool().query("SELECT 1 FROM documents WHERE id = $1", [a.body.id]);
    expect(left.rowCount).toBe(0);
    const chunks = await getPool().query("SELECT 1 FROM chunks WHERE doc_id = $1", [a.body.id]);
    expect(chunks.rowCount).toBe(0);
  });

  it("cada upload faz a limpeza preguiçosa dos vencidos e vencidos não ocupam vaga", async () => {
    const a = await uploadAs(BIBLIOTECA);
    const { getPool } = await import("../src/lib/db");
    await getPool().query("UPDATE documents SET expires_at = now() - interval '1 second' WHERE id = $1", [a.body.id]);
    const b = await uploadAs(LABORATORIO);
    expect(b.res.status).toBe(201);
    const left = await getPool().query("SELECT 1 FROM documents WHERE id = $1", [a.body.id]);
    expect(left.rowCount).toBe(0);
  });
});

describe("sem banco", () => {
  it.skipIf(available)("os testes de integração foram ignorados porque o Postgres não está acessível", () => {
    expect(available).toBe(false);
  });
});
