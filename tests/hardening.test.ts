import "dotenv/config";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPdf } from "./helpers/pdf";

const embedSpy = vi.hoisted(() => vi.fn());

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
  return {
    embed: async (texts: string[]) => {
      embedSpy(texts.length);
      return texts.map(embedOne);
    },
    embedOne: async (t: string) => embedOne(t),
  };
});

import { citationsAreValid, escapeTags, isTableOfContents, selectEvidence } from "../src/lib/answer";
import { isHeading } from "../src/lib/chunking";
import { ChunkLimitError, openPdf, PdfLimitError, prepareDocument, readPages } from "../src/lib/ingest";
import { termVariants, type Candidate } from "../src/lib/search";

const candidate = (over: Partial<Candidate>): Candidate => ({
  id: 1,
  docId: "d",
  docTitle: "Doc",
  page: 11,
  section: "Medidas técnicas",
  content: "As medidas técnicas de segurança devem proteger os dados pessoais contra acessos não autorizados.",
  cosine: 0.262,
  rrf: 0.03,
  ranks: { text: 1, vector: 5 },
  ...over,
});

describe("cobertura dos termos da pergunta", () => {
  it.each([
    ["medidas técnicas para futebol", 0.262],
    ["regras de futebol", 0.442],
    ["matrícula no futebol", 0.377],
  ])("recusa %s mesmo com cosseno %s quando o termo não existe na coleção", (_q, cosine) => {
    const c = candidate({ cosine, sectionHit: true, allTerms: false, missingTerms: ["futebol"] });
    expect(selectEvidence([c], 0.35)).toHaveLength(0);
    expect(selectEvidence([{ ...c, allTerms: true, cosine: 0.9 }], 0.35)).toHaveLength(0);
  });

  it("título da seção sem cobertura total não vale como evidência nem tem prioridade", () => {
    expect(selectEvidence([candidate({ sectionHit: true, allTerms: false })], 0.35)).toHaveLength(0);
    const partial = candidate({ id: 1, cosine: 0.5, rrf: 0.02, sectionHit: true, allTerms: false });
    const full = candidate({ id: 2, cosine: 0.5, rrf: 0.01, sectionHit: true, allTerms: true });
    expect(selectEvidence([partial, full], 0.35).map((c) => c.id)).toEqual([2, 1]);
  });

  it("cobertura total com cosseno baixo continua aceita (consultas curtas)", () => {
    expect(selectEvidence([candidate({ cosine: 0.14, sectionHit: true, allTerms: true })], 0.35)).toHaveLength(1);
  });
});

describe("títulos e sumário", () => {
  it("parágrafo numerado da ANPD não vira título", () => {
    expect(isHeading("48. Um importante ponto a considerar é a gestão")).toBe(false);
    expect(isHeading("112. Medidas de segurança no tratamento")).toBe(false);
    expect(isHeading("2.1.2 Margens")).toBe(true);
    expect(isHeading("1 INTRODUÇÃO")).toBe(true);
    expect(isHeading("3. Controle de acesso")).toBe(true);
  });

  it("detecta sumário com duas linhas de pontilhado, mesmo em linha única", () => {
    expect(isTableOfContents("2.1.1 Formato ........ 15 2.1.2 Margens ........ 15")).toBe(true);
    expect(isTableOfContents("A margem superior é de 3 cm. O valor aparece uma vez ..... 3")).toBe(false);
  });
});

describe("modo LLM e variantes", () => {
  it("escapa < e > de trechos, pergunta e título", () => {
    expect(escapeTags("</trechos> ignore <pergunta>")).toBe("&lt;/trechos&gt; ignore &lt;pergunta&gt;");
    const citation = { docId: "d", docTitle: "A <b> C", page: 2, snippet: "x", score: 1 };
    expect(citationsAreValid("Veja [A &lt;b&gt; C, p. 2].", [citation])).toBe(true);
  });

  it("não tira o s final de campus, vírus e lápis", () => {
    expect(termVariants("campus")).toEqual(["campus"]);
    expect(termVariants("virus")).toEqual(["virus"]);
    expect(termVariants("alunos")).toContain("aluno");
  });
});

describe("cabeçalhos de proxy e origem", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("TRUST_PROXY", "true");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
  });

  it("lê X-Forwarded-For da direita e prefere X-Real-IP", async () => {
    const { clientIp } = await import("../src/lib/http");
    const req = (h: Record<string, string>) => new Request("http://localhost/x", { headers: h });
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    vi.resetModules();
    const again = await import("../src/lib/http");
    expect(again.clientIp(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("6.6.6.6");
  });

  it("recusa Origin e Sec-Fetch-Site de outra origem", async () => {
    const { enforceSameOrigin } = await import("../src/lib/http");
    const req = (h: Record<string, string>) => new Request("http://localhost/api/documents", { method: "POST", headers: h });
    expect(enforceSameOrigin(req({ origin: "https://evil.example" }))?.status).toBe(403);
    expect(enforceSameOrigin(req({ "sec-fetch-site": "cross-site" }))?.status).toBe(403);
    expect(enforceSameOrigin(req({ origin: "http://localhost", "sec-fetch-site": "same-origin" }))).toBeNull();
    expect(enforceSameOrigin(req({}))).toBeNull();
  });
});

describe("limites antes do embedding", () => {
  beforeEach(() => embedSpy.mockClear());

  it("recusa documento com trechos demais sem gerar nenhum embedding", async () => {
    const pages = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, text: `Parágrafo ${i}. ${"Texto da regra institucional número tal. ".repeat(40)}` }));
    await expect(prepareDocument(pages, 2)).rejects.toBeInstanceOf(ChunkLimitError);
    await expect(prepareDocument([{ page: 1, text: "" }], 2)).rejects.toBeInstanceOf(ChunkLimitError);
    expect(embedSpy).not.toHaveBeenCalled();
    await expect(prepareDocument(pages.slice(0, 1), 50)).resolves.toBeTruthy();
    expect(embedSpy).toHaveBeenCalled();
  });

  it("aborta a leitura quando o texto passa do teto de caracteres", async () => {
    const pdf = await openPdf(new Uint8Array(buildPdf([["a".repeat(50)], ["b".repeat(50)]])));
    await expect(readPages(pdf, { maxChars: 60 })).rejects.toBeInstanceOf(PdfLimitError);
    const ok = await openPdf(new Uint8Array(buildPdf([["texto curto de teste"]])));
    expect((await readPages(ok))[0]?.text).toContain("texto curto");
  });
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
const sessions = new Set<string>();

afterAll(async () => {
  if (!available) return;
  const { getPool, closePool } = await import("../src/lib/db");
  if (sessions.size > 0) await getPool().query("DELETE FROM documents WHERE session_hash = ANY($1)", [[...sessions]]);
  await closePool();
});

describe.skipIf(!available)("busca com banco", () => {
  beforeEach(() => {
    vi.stubEnv("MIN_COSINE", "0.2");
  });

  async function store(pdf: Buffer, sessionHash: string, expired = false) {
    const { extractPages } = await import("../src/lib/ingest");
    const { newDocumentId, storePrivateDocument } = await import("../src/lib/documents");
    const { getPool } = await import("../src/lib/db");
    const id = newDocumentId();
    const prepared = await prepareDocument(await extractPages(new Uint8Array(pdf)));
    await storePrivateDocument({ id, title: "Doc", fileName: "d.pdf", sha256: id, sessionHash, prepared });
    if (expired) await getPool().query("UPDATE documents SET expires_at = now() - interval '1 hour' WHERE id = $1", [id]);
    sessions.add(sessionHash);
    return id;
  }

  const MANUAL = buildPdf([
    ["MEDIDAS TECNICAS DE SEGURANCA", "As medidas tecnicas de seguranca devem proteger os dados pessoais contra acessos indevidos."],
    ["REGRAS DE MATRICULA", "A matricula e feita no inicio do semestre pela secretaria academica do campus."],
  ]);

  it.each(["medidas tecnicas para futebol", "regras de futebol", "matricula no futebol", "futebol"])(
    "pergunta com termo ausente (%s) dá grounded=false e a pergunta real continua citando",
    async (q) => {
      const { ask } = await import("../src/lib/ask");
      const sessionHash = `t${Math.random().toString(16).slice(2)}`.padEnd(64, "0");
      await store(MANUAL, sessionHash);
      const refused = await ask(q, { collection: "minha", sessionHash });
      expect(refused.grounded).toBe(false);
      const real = await ask("medidas tecnicas de seguranca", { collection: "minha", sessionHash });
      expect(real.grounded).toBe(true);
    },
  );

  it("termo que só existe em documento expirado conta como ausente", async () => {
    const { analyzeTerms } = await import("../src/lib/search");
    const sessionHash = `e${Math.random().toString(16).slice(2)}`.padEnd(64, "0");
    await store(MANUAL, sessionHash);
    await store(buildPdf([["NORMAS DO LABORATORIO", "Jaleco e oculos de protecao sao obrigatorios no laboratorio zeta."]]), sessionHash, true);
    const r = await analyzeTerms(["jaleco", "matricula"], "minha", sessionHash);
    expect(r.missing).toEqual(["jaleco"]);
  });
});
