import "dotenv/config";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashToken } from "../src/lib/session";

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
    await client.query("SELECT is_active FROM chunks LIMIT 1");
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const available = await databaseAvailable();
const TOKEN = "t".repeat(43);
const OTHER = "o".repeat(43);
const ID = "u-aaaaaaaaaaaaaaaa";
const EXPIRED = "u-bbbbbbbbbbbbbbbb";
const SCOPED = "u-cccccccccccccccc";
const COMPETING = "u-dddddddddddddddd";
const SCOPED_EXPIRED = "u-eeeeeeeeeeeeeeee";
const incisos = Array.from({ length: 8 }, (_, i) => `${["I", "II", "III", "IV", "V", "VI", "VII", "VIII"][i]} - exigência número ${i + 1} do procedimento descrito, com texto suficiente para pesar no limite de caracteres do trecho.`);
const PAGES = [
  { page: 1, text: ["Art. 1o O procedimento obedece às regras seguintes:", ...incisos.slice(0, 4)].join("\n") },
  { page: 2, text: [...incisos.slice(4), "Art. 2o B de teste.", "Art. 3o C de teste.", "Art. 4o D de teste.", "Art. 5o E de teste.", "Art. 6o F de teste."].join("\n") },
];

async function insert(id: string, sessionHash: string, expiresAt: Date) {
  const { prepareDocument, insertDocument } = await import("../src/lib/ingest");
  const { getPool } = await import("../src/lib/db");
  const prepared = await prepareDocument(PAGES);
  expect(prepared.chunking).toBe("artigo");
  const client = await getPool().connect();
  try {
    await insertDocument(client, { id, title: "Norma de teste", sourceUrl: null, fileName: "n.pdf", sha256: "x", collection: "minha", sessionHash, expiresAt }, prepared);
  } finally {
    client.release();
  }
  return prepared;
}

function call(id: string, artigo: string, token?: string) {
  return import("../src/app/api/documents/[id]/articles/[artigo]/route").then(({ GET }) =>
    GET(new Request(`http://localhost/api/documents/${id}/articles/${artigo}`, { headers: token ? { cookie: `docrag_session=${token}` } : {} }), {
      params: Promise.resolve({ id, artigo }),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("RATE_LIMIT_MAX", "1000");
  (globalThis as { __docragLimiters?: unknown }).__docragLimiters = undefined;
});

afterAll(async () => {
  if (!available) return;
  const { getPool, closePool } = await import("../src/lib/db");
  await getPool().query("DELETE FROM documents WHERE id = ANY($1)", [[ID, EXPIRED, SCOPED, COMPETING, SCOPED_EXPIRED]]);
  await closePool();
});

describe.skipIf(!available)("GET /api/documents/{id}/articles/{artigo}", () => {
  it("remonta o artigo longo (vários trechos) numa única resposta, só para a sessão dona", async () => {
    const prepared = await insert(ID, hashToken(TOKEN), new Date(Date.now() + 3_600_000));
    expect(prepared.chunks.filter((c) => c.norma?.artigo === 1).length).toBeGreaterThan(1);

    const res = await call(ID, "1", TOKEN);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { artigo: number; label: string; page: number; pageEnd: number; node: { text: string; children: { label: string }[] } };
    expect(body).toMatchObject({ artigo: 1, label: "Art. 1", page: 1, pageEnd: 2 });
    expect(body.node.text).toContain("O procedimento obedece");
    expect(body.node.children.map((c) => c.label)).toEqual(["I", "II", "III", "IV", "V", "VI", "VII", "VIII"]);

    expect((await call(ID, "3", TOKEN)).status).toBe(200);
    expect((await call(ID, "99", TOKEN)).status).toBe(404);
    expect((await call(ID, "1", OTHER)).status).toBe(404);
    expect((await call(ID, "1")).status).toBe(404);
  });

  it("valida os parâmetros (400) e não serve documento vencido", async () => {
    expect((await call(ID, "abc", TOKEN)).status).toBe(400);
    expect((await call(ID, "0", TOKEN)).status).toBe(400);
    expect((await call("../x", "1", TOKEN)).status).toBe(400);
    await insert(EXPIRED, hashToken(TOKEN), new Date(Date.now() - 1000));
    expect((await call(EXPIRED, "1", TOKEN)).status).toBe(404);
  });
});

describe.skipIf(!available)("busca com documento selecionado", () => {
  it("restringe busca lexical e vetorial ao documento, à sessão e à validade", async () => {
    const { hybridSearch } = await import("../src/lib/search");
    const valid = new Date(Date.now() + 3_600_000);
    const owner = hashToken(TOKEN);
    await insert(SCOPED, owner, valid);
    await insert(COMPETING, owner, valid);
    await insert(SCOPED_EXPIRED, owner, new Date(Date.now() - 1000));
    for (const mode of ["text", "vector", "hybrid"] as const) {
      const scope = { collection: "minha", sessionHash: hashToken(TOKEN), mode } as const;
      const candidates = await hybridSearch("exigência procedimento", { ...scope, docId: SCOPED });
      expect([...new Set(candidates.map((c) => c.docId))]).toEqual([SCOPED]);
      await expect(hybridSearch("exigência procedimento", { ...scope, docId: SCOPED, sessionHash: hashToken(OTHER) })).resolves.toEqual([]);
      await expect(hybridSearch("exigência procedimento", { ...scope, docId: SCOPED_EXPIRED })).resolves.toEqual([]);
      await expect(hybridSearch("exigência procedimento", { ...scope, docId: SCOPED, collection: "exemplos" })).resolves.toEqual([]);
    }
  });
});

describe.skipIf(!available)("is_active e índice HNSW", () => {
  it("só o chunking vigente fica ativo e a busca vetorial dos exemplos usa o HNSW parcial", async () => {
    const { getPool } = await import("../src/lib/db");
    const { rows } = await getPool().query("SELECT count(*)::int AS n FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE c.is_active <> (c.chunking = d.chunking)");
    expect(rows[0].n).toBe(0);

    const { VECTOR_SQL } = await import("../src/lib/search-sql");
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      // O corpus dos exemplos é pequeno e o planner prefere ordenar; sem o Sort ele precisa achar o índice parcial.
      await client.query("SET LOCAL enable_sort = off");
      const vec = `[${new Array(384).fill(0.05).join(",")}]`;
      const plan = await client.query(`EXPLAIN ${VECTOR_SQL}`, [vec, 20, "exemplos"]);
      await client.query("ROLLBACK");
      const text = plan.rows.map((r: Record<string, string>) => r["QUERY PLAN"]).join("\n");
      expect(text).toContain("chunks_embedding_active_idx");
    } finally {
      client.release();
    }
  });
});
