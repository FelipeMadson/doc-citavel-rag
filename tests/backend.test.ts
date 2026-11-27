import { describe, expect, it } from "vitest";
import { composeAnswer, extractiveProvider, NOT_FOUND_MESSAGE } from "../src/lib/answer";
import { chunkDocument } from "../src/lib/chunking";
import { reciprocalRankFusion } from "../src/lib/rrf";
import type { Candidate } from "../src/lib/search";
import { askBodySchema, docIdSchema, normalizeQuestion, pageParamSchema } from "../src/lib/validation";

describe("indexação", () => {
  it("preserva a página e herda a seção sem indexar a numeração", () => {
    const chunks = chunkDocument([
      { page: 1, text: "CAPÍTULO I\nPolíticas de acesso.\n1" },
      { page: 2, text: "A revisão é anual.\n2" },
    ]);
    expect(chunks[1]).toMatchObject({
      page: 2,
      section: "CAPÍTULO I",
      content: "A revisão é anual.",
    });
  });
});

describe("busca híbrida", () => {
  it("prioriza o trecho que aparece nas duas listas", () => {
    const result = reciprocalRankFusion([[{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }]]);
    expect(result.map(({ id }) => id)).toEqual([2, 1, 3]);
    expect(result[0]).toMatchObject({ ranks: [2, 1] });
  });
});

describe("entrada da API", () => {
  it("normaliza espaços e caracteres de controle", () => {
    expect(normalizeQuestion("  regras\tde\n acesso ")).toBe("regras de acesso");
  });

  it.each([{ question: "  " }, { question: "x".repeat(501) }, { question: 42 }, { question: "teste", extra: true }])(
    "rejeita um corpo inválido %#",
    (body) => expect(askBodySchema.safeParse(body).success).toBe(false),
  );

  it("rejeita documento e página fora do formato", () => {
    expect(docIdSchema.safeParse("../guia").success).toBe(false);
    expect(pageParamSchema.safeParse("0").success).toBe(false);
    expect(pageParamSchema.safeParse("2").data).toBe(2);
  });
});

describe("resposta extrativa", () => {
  const candidate: Candidate = {
    id: 1, section: null, docId: "guia", docTitle: "Guia", page: 2, content: "A revisão é anual.",
    cosine: 0.52, rrf: 0.03, ranks: { text: 1, vector: 1 },
  };

  it("cita o trecho e a página recuperados", async () => {
    const result = await composeAnswer("Quando é a revisão?", [candidate], extractiveProvider, 0.35);
    expect(result.grounded).toBe(true);
    expect(result.citations[0]).toMatchObject({ docId: "guia", page: 2, snippet: "A revisão é anual." });
  });

  it("recusa um resultado fraco sem apoio lexical", async () => {
    const result = await composeAnswer(
      "Qual é o prazo?", [{ ...candidate, ranks: { text: 0, vector: 1 } }], extractiveProvider, 0.35,
    );
    expect(result).toEqual({ answer: NOT_FOUND_MESSAGE, grounded: false, citations: [] });
  });
});
