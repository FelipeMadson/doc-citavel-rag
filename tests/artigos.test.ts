import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildCitations } from "@/lib/answer";
import { openPdf, readPages } from "@/lib/ingest";
import { chunkNormas, MAX_ARTIGO_CHARS } from "@/lib/normas/chunks";
import { citableUnits, validateCitation } from "@/lib/normas/cite";
import { locate, parseNormas } from "@/lib/normas/parser";
import type { Candidate } from "@/lib/search";

const page = (n: number, ...lines: string[]) => ({ page: n, text: lines.join("\n") });
const filler = (n: number) => Array.from({ length: n }, (_, i) => `Art. ${i + 2}o Dispõe sobre o item ${i + 2} do regulamento.`);

describe("aninhamento: norma citada dentro de um artigo", () => {
  const lines = [
    "Art. 1o Início.",
    "Art. 2o B.",
    "Art. 3o C.",
    "Art. 4o O Regimento passa a vigorar com a redação:",
    '"Art. 179. Compete ao colegiado:',
    "I - decidir;",
    "II - propor;",
    'III - votar."',
    "Art. 5o Fim.",
  ];

  it("marca o Art. 179 transcrito como citação e não cria incisos do Art. 4", () => {
    const r = parseNormas([page(1, ...lines)]);
    expect(r.artigos.map((a) => a.numero)).toEqual([1, 2, 3, 4, 5]);
    const a4 = r.artigos[3];
    expect(a4?.children.map((c) => c.kind)).toEqual(["citacao"]);
    expect(locate(r, { artigo: 4, inciso: "II" })).toBeNull();
    expect(a4?.children[0]?.text).toContain("Art. 179");
    expect(citableUnits(a4 as never, 4).map((u) => u.alvo)).toEqual([{ artigo: 4 }]);
  });
});

describe("fim do articulado", () => {
  it("não absorve a resolução de aprovação no último artigo", () => {
    const r = parseNormas([
      page(1, "Art. 1o A.", "Art. 2o B.", "Art. 3o Este Regimento entra em vigor na data de sua publicação."),
      page(2, "RESOLUÇÃO CONSUP / IFCE Nº 206, DE 29 DE JULHO DE 2024", "RESOLVE:", "Art. 1º Aprovar, ad referendum, as alterações."),
    ]);
    expect(r.artigos.map((a) => a.numero)).toEqual([1, 2, 3]);
    expect(r.artigos[2]?.text).toBe("Este Regimento entra em vigor na data de sua publicação.");
    expect(r.artigos[2]?.pageEnd).toBe(1);
    expect(r.avisos.some((w) => w.includes("Fim do articulado"))).toBe(true);
  });

  it("RESOLVE antes do Art. 1º é preâmbulo e não encerra nada", () => {
    const r = parseNormas([page(1, "RESOLUÇÃO Nº 27, DE 2016", "RESOLVE:", "Art. 1o A.", "Art. 2o B.")]);
    expect(r.artigos).toHaveLength(2);
  });
});

describe("chunking por artigo", () => {
  it("um trecho por artigo, com rótulo e caminho de capítulo", () => {
    const chunks = chunkNormas([page(1, "CAPÍTULO I", "DAS REGRAS", "Art. 1o Primeiro.", ...filler(5), "§ 1o Detalhe do segundo.")]);
    expect(chunks).toHaveLength(6);
    expect(chunks?.[0]).toMatchObject({ section: expect.stringContaining("CAPÍTULO I"), norma: { artigo: 1, label: "Art. 1" } });
    expect(chunks?.[1]?.content).toContain("Art. 2");
  });

  it("divide artigo longo em grupos de subunidades, o primeiro com o caput", () => {
    const incisos = Array.from({ length: 12 }, (_, i) => `${["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"][i]} - ${"requisito ".repeat(12)}.`);
    const chunks = chunkNormas([page(1, "Art. 1o Caput:", ...incisos, ...filler(5))]) ?? [];
    const first = chunks.filter((c) => c.norma?.artigo === 1);
    expect(first.length).toBeGreaterThan(1);
    expect(first[0]?.content).toContain("Caput");
    expect(first[1]?.content).toContain("continuação");
    expect(first.every((c) => c.content.length <= MAX_ARTIGO_CHARS + 200)).toBe(true);
  });

  it("devolve null sem estrutura normativa (cai no chunking por página)", () => {
    expect(chunkNormas([page(1, "Um texto corrido qualquer sobre culinária.", "Sem artigos aqui.")])).toBeNull();
  });
});

describe("validação da citação", () => {
  const r = parseNormas([page(1, "Art. 1o Caput.", "§ 1o Prazo de dez dias:", "I - para recurso;", "II - para defesa.")]);
  const art = r.artigos[0] as never;

  it("aceita trecho que vem do nó indicado", () => {
    expect(validateCitation(art, { artigo: 1, paragrafo: "1", inciso: "II" }, "para defesa.")).toBe(true);
  });

  it("rejeita nó inexistente e texto de outro nó", () => {
    expect(validateCitation(art, { artigo: 1, paragrafo: "2" }, "Prazo")).toBe(false);
    expect(validateCitation(art, { artigo: 1, paragrafo: "1", inciso: "III" }, "para defesa.")).toBe(false);
    expect(validateCitation(art, { artigo: 1, paragrafo: "1", inciso: "I" }, "para defesa.")).toBe(false);
  });

  it("buildCitations descarta a citação que não confere e deixa vazio sem nenhuma válida", () => {
    const cand = (label: string, node: object): Candidate =>
      ({ chunkId: 1, docId: "d", docTitle: "D", page: 1, section: null, content: "x", cosine: 0.8, rrf: 1, ranks: { text: 1, vector: 1 }, norma: { artigo: 1, label, node } }) as unknown as Candidate;
    const ok = buildCitations([cand("Art. 1", art)], "prazo para recurso");
    expect(ok[0]?.label).toMatch(/^Art\. 1/);
    const broken = { ...(art as object), text: "", children: [] };
    expect(buildCitations([cand("Art. 1", broken)], "prazo para recurso")).toEqual([]);
  });
});

const IFCE = "data/ifce-regimento-geral.pdf";
describe.skipIf(!existsSync(IFCE))("parseNormas no Regimento do IFCE, com cabeçalho e rodapé reais (npm run download)", () => {
  it("detecta os 129 artigos em ordem e remove o cabeçalho/rodapé", async () => {
    const r = parseNormas(await readPages(await openPdf(new Uint8Array(await readFile(IFCE)))));
    expect(r.artigos.map((a) => a.numero)).toEqual(Array.from({ length: 129 }, (_, i) => i + 1));
    expect(r.linhasRemovidas).toBeGreaterThan(150);
    expect(r.artigos.some((a) => /SEI 23255|pg\. \d+/.test(a.text))).toBe(false);
    expect(r.artigos[128]?.text).not.toContain("Aprovar");
    expect(r.artigos[128]?.pageEnd).toBe(108);
  });
});
