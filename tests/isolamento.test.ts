import "dotenv/config";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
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
let ipCounter = 0;
const ip = () => `10.2.${Math.floor(ipCounter / 250)}.${(++ipCounter % 250) + 1}`;
const createdSessions = new Set<string>();

/** Documentos com vocabulário em comum ("prazo", "regulamento", "pedido") e um assunto próprio cada. */
const TEMAS = [
  { assunto: "emprestimo de livros", fato: "quatorze dias corridos", pergunta: "Qual o prazo do emprestimo de livros?" },
  { assunto: "reserva de salas de estudo", fato: "quarenta e oito horas de antecedencia", pergunta: "Qual o prazo para a reserva de salas de estudo?" },
  { assunto: "acesso ao laboratorio quimico", fato: "cinco dias uteis", pergunta: "Qual o prazo do pedido de acesso ao laboratorio quimico?" },
  { assunto: "estacionamento do campus", fato: "trinta dias de validade", pergunta: "Qual o prazo do pedido de estacionamento do campus?" },
];

function pdfDoTema(i: number): Buffer {
  const t = TEMAS[i]!;
  return buildPdf([
    [`REGULAMENTO DE ${t.assunto.toUpperCase()}`, `Art. 1 O prazo do pedido de ${t.assunto} e de ${t.fato}.`],
    [`Art. 2 O regulamento de ${t.assunto} se aplica a todos os usuarios do campus.`, `Art. 3 O pedido de ${t.assunto} e analisado pela secretaria.`],
  ]);
}

async function routes() {
  const [docs, ask] = await Promise.all([import("../src/app/api/documents/route"), import("../src/app/api/ask/route")]);
  return { docs, ask };
}

async function upload(pdf: Buffer, cookie?: string) {
  const { docs } = await routes();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(pdf)], "regras.pdf", { type: "application/pdf" }));
  const res = await docs.POST(new Request("http://localhost/api/documents", { method: "POST", body: form, headers: { "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) } }));
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string };
  const sessionCookie = cookie ?? (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const token = sessionCookie.split("=")[1];
  if (token) createdSessions.add((await import("../src/lib/session")).hashToken(token));
  return { id: body.id, cookie: sessionCookie };
}

interface AskBody {
  grounded: boolean;
  answer: string;
  citations: { docId: string; snippet: string }[];
}

async function ask(payload: Record<string, unknown>, cookie?: string): Promise<{ status: number; body: AskBody }> {
  const { ask: route } = await routes();
  const res = await route.POST(
    new Request("http://localhost/api/ask", {
      method: "POST",
      body: JSON.stringify({ collection: "minha", ...payload }),
      headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) },
    }),
  );
  return { status: res.status, body: (await res.json()) as AskBody };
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
  if (createdSessions.size > 0) await getPool().query("DELETE FROM documents WHERE session_hash = ANY($1)", [[...createdSessions]]);
  await closePool();
});

describe.skipIf(!available)("POST /api/ask repassa o docId até a busca", () => {
  it("restringe as citações ao documento escolhido e trata docId desconhecido, alheio e inválido", async () => {
    const a = await upload(pdfDoTema(0));
    const b = await upload(pdfDoTema(1), a.cookie); // mesma sessão: dois documentos que competem pelo vocabulário
    const pergunta = "Qual o prazo do pedido do regulamento?";

    for (const alvo of [a.id, b.id]) {
      const res = await ask({ question: pergunta, docId: alvo }, a.cookie);
      expect(res.status).toBe(200);
      expect(res.body.citations.length).toBeGreaterThan(0);
      expect(res.body.citations.every((c) => c.docId === alvo)).toBe(true);
    }

    // Sem docId a busca cobre os dois documentos da sessão; o filtro é o que separa o resultado acima.
    const geral = await ask({ question: pergunta }, a.cookie);
    expect(new Set(geral.body.citations.map((c) => c.docId))).toEqual(new Set([a.id, b.id]));

    const desconhecido = await ask({ question: pergunta, docId: "u-0000000000000000" }, a.cookie);
    expect(desconhecido.body).toMatchObject({ grounded: false, citations: [] });

    const outraSessao = await upload(pdfDoTema(2));
    const alheio = await ask({ question: pergunta, docId: a.id }, outraSessao.cookie);
    expect(alheio.body).toMatchObject({ grounded: false, citations: [] });
    const semCookie = await ask({ question: pergunta, docId: a.id });
    expect(semCookie.body).toMatchObject({ grounded: false, citations: [] });

    expect((await ask({ question: pergunta, docId: "../guia" }, a.cookie)).status).toBe(400);
  });
});

describe.skipIf(!available)("PDFs concorrentes", () => {
  it("quatro sessões enviam e perguntam em paralelo sem vazar um documento para outra sessão", async () => {
    const sessoes = await Promise.all(TEMAS.map((_, i) => upload(pdfDoTema(i))));
    expect(new Set(sessoes.map((s) => s.id)).size).toBe(TEMAS.length);

    // Matriz sessão x pergunta, toda em paralelo: 16 consultas, 4 próprias e 12 cruzadas.
    const celulas = await Promise.all(
      sessoes.flatMap((sessao, dono) =>
        TEMAS.map(async (tema, assunto) => ({ dono, assunto, res: await ask({ question: tema.pergunta }, sessao.cookie) })),
      ),
    );
    expect(celulas).toHaveLength(TEMAS.length ** 2);

    let vazamentos = 0;
    for (const { dono, res } of celulas) {
      expect(res.status).toBe(200);
      vazamentos += res.body.citations.filter((c) => c.docId !== sessoes[dono]!.id).length;
    }
    expect(vazamentos).toBe(0);

    // Cada sessão acha o fato do próprio documento.
    for (const { dono, assunto, res } of celulas.filter((c) => c.dono === c.assunto)) {
      expect({ assunto, grounded: res.body.grounded }).toEqual({ assunto, grounded: true });
      expect(res.body.citations.some((c) => c.docId === sessoes[dono]!.id && c.snippet.includes(TEMAS[assunto]!.fato))).toBe(true);
    }

    // Com docId, nenhuma citação escapa do documento pedido.
    const comFiltro = await Promise.all(sessoes.map((s, i) => ask({ question: TEMAS[i]!.pergunta, docId: s.id }, s.cookie)));
    comFiltro.forEach((res, i) => expect(res.body.citations.every((c) => c.docId === sessoes[i]!.id)).toBe(true));
  });
});
