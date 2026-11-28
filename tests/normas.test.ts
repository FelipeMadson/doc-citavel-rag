import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { openPdf, readPages } from "@/lib/ingest";
import { citableUnits, pickScopedUnit } from "@/lib/normas/cite";
import { queryTerms, termVariants } from "@/lib/search";
import { formatCitation, locate, parseNormas, romanToInt, stripPageFurniture } from "@/lib/normas/parser";

const page = (n: number, ...lines: string[]) => ({ page: n, text: lines.join("\n") });

describe("parseNormas: Art. 1º versus Art. 10", () => {
  it("lê 'Art. 1o' e 'Art. 10.' como artigos distintos, na ordem", () => {
    const r = parseNormas([
      page(1, "Art. 1o Esta norma vale.", "Art. 2o Segue.", "Art. 3o A", "Art. 4o B", "Art. 5o C", "Art. 6o D", "Art. 7o E", "Art. 8o F", "Art. 9o G", "Art. 10. O décimo."),
    ]);
    expect(r.artigos.map((a) => a.numero)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.artigos[0]?.text).toBe("Esta norma vale.");
    expect(r.artigos[9]?.text).toBe("O décimo.");
  });

  it("não abre artigo quando a linha quebrada só começa com 'Art. 1º do Decreto'", () => {
    const r = parseNormas([page(1, "Art. 1o Texto inicial que cita o", "Art. 1º do Decreto 9.235 e segue.", "Art. 2o Próximo.")]);
    expect(r.artigos.map((a) => a.numero)).toEqual([1, 2]);
    expect(r.artigos[0]?.text).toContain("Art. 1º do Decreto 9.235 e segue.");
  });

  it("não abre artigo no considerando antes do Art. 1º nem na citação no meio da frase", () => {
    const r = parseNormas([
      page(1, "CONSIDERANDO o disposto", "Art. 12 do Estatuto, alterado.", "RESOLVE:", "Art. 1o Altera.", "Parágrafo único. Vale conforme o art. 30, § 5º."),
    ]);
    expect(r.artigos).toHaveLength(1);
    expect(r.preambulo?.text).toContain("Art. 12 do Estatuto");
    expect(r.artigos[0]?.children[0]?.label).toBe("Parágrafo único");
  });

  it("aceita ponto solto antes do artigo (extração suja)", () => {
    const r = parseNormas([page(1, "Art. 1o A.", ".Art. 2o B.")]);
    expect(r.artigos.map((a) => a.numero)).toEqual([1, 2]);
  });
});

describe("parseNormas: incisos, alíneas e parágrafos quebrados", () => {
  it("junta o inciso quebrado em várias linhas", () => {
    const r = parseNormas([page(1, "Art. 1o Para tanto:", "I - documento de identificação", "válido e com foto;", "II – comprovante de residência.")]);
    const art = r.artigos[0];
    expect(art?.children.map((c) => c.label)).toEqual(["I", "II"]);
    expect(art?.children[0]?.text).toBe("documento de identificação válido e com foto;");
  });

  it("segue inciso e alínea que atravessam a virada de página", () => {
    const r = parseNormas([
      page(6, "Art. 1o Intro.", "I - a;", "II - b;", "III - c;", "IV - d;", "V - e;", "VI - organização curricular, contendo:", "a) matriz curricular;"),
      page(7, "b) fluxograma;", "c) ementário dos componentes", "curriculares;", "VII - critérios."),
    ]);
    const inc = r.artigos[0]?.children[5];
    expect(inc?.children.map((c) => c.label)).toEqual(["a", "b", "c"]);
    expect(inc?.children[2]?.text).toBe("ementário dos componentes curriculares;");
    expect(inc?.children[2]?.pageStart).toBe(7);
  });

  it("estende o intervalo de páginas do artigo que continua na página seguinte", () => {
    const r = parseNormas([page(3, "Art. 5o O objetivo:", "I - ministrar ensino;"), page(4, "II - oferecer educação continuada;", "Art. 6o Outro.")]);
    expect(r.artigos[0]).toMatchObject({ pageStart: 3, pageEnd: 4 });
    expect(r.artigos[1]).toMatchObject({ pageStart: 4, pageEnd: 4 });
  });

  it("recomeça a numeração dos incisos em cada parágrafo", () => {
    const r = parseNormas([page(1, "Art. 1o X.", "I - a;", "II - b;", "§ 1o Y:", "I - c;", "II - d;", "§ 2o Z.")]);
    const art = r.artigos[0];
    expect(art?.children.map((c) => c.label)).toEqual(["I", "II", "§ 1º", "§ 2º"]);
    expect(art?.children[2]?.children.map((c) => c.label)).toEqual(["I", "II"]);
  });

  it("não trata 'I - …' fora de sequência como inciso", () => {
    const r = parseNormas([page(1, "Art. 1o X:", "I - a;", "II - b;", "I - lista de outra coisa citada no texto.")]);
    expect(r.artigos[0]?.children).toHaveLength(2);
    expect(r.artigos[0]?.children[1]?.text).toContain("I - lista de outra coisa");
  });

  it("registra a lacuna quando o PDF pula um inciso (VI → VIII)", () => {
    const r = parseNormas([page(1, "Art. 1o X:", "I - a;", "II - b;", "III - c;", "IV - d;", "V - e;", "VI - f;", "VIII - h;")]);
    expect(r.artigos[0]?.children.at(-1)).toMatchObject({ label: "VIII", flags: ["lacuna"] });
    expect(r.avisos[0]).toContain("falta o 7");
  });

  it("lê § sem espaço, § 10 e a grafia errada de 'Parágrafo único'", () => {
    const r = parseNormas([page(1, "Art. 1o X.", "§1o A.", "§ 2o B.", "§3o C", "§4o D", "§5o E", "§6o F", "§7o G", "§8o H", "§9o I", "§ 10o J."), page(2, "Art. 2o Y.", "Paráfrafo único. Z.")]);
    expect(r.artigos[0]?.children.map((c) => c.label)).toEqual(["§ 1º", "§ 2º", "§ 3º", "§ 4º", "§ 5º", "§ 6º", "§ 7º", "§ 8º", "§ 9º", "§ 10"]);
    expect(r.artigos[1]?.children[0]).toMatchObject({ label: "Parágrafo único", text: "Z." });
  });

  it("recupera o § que o PDF perdeu, só na sequência esperada", () => {
    const r = parseNormas([page(1, "Art. 1o Prazo.", "1o O prazo máximo é o dobro.", "2o O estudante com deficiência pode ter mais.", "Art. 2o Novo.")]);
    expect(r.artigos[0]?.children.map((c) => `${c.label}|${c.flags}`)).toEqual(["§ 1º|simbolo-inferido", "§ 2º|simbolo-inferido"]);
    expect(r.avisos).toHaveLength(2);
  });
});

describe("parseNormas: estrutura e cabeçalho/rodapé", () => {
  it("associa capítulo e seção, inclusive com o título na página seguinte", () => {
    const r = parseNormas([
      page(1, "CAPÍTULO III", "DA ADAPTAÇÃO CURRICULAR, DAS TRANSFERÊNCIAS E DO", "INGRESSO", "Art. 1o A.", "Seção II"),
      page(2, "Das Transferências e do Ingresso", "Art. 2o B."),
    ]);
    expect(r.artigos[0]?.estrutura.capitulo).toBe("CAPÍTULO III — DA ADAPTAÇÃO CURRICULAR, DAS TRANSFERÊNCIAS E DO INGRESSO");
    expect(r.artigos[1]?.estrutura).toEqual({
      capitulo: "CAPÍTULO III — DA ADAPTAÇÃO CURRICULAR, DAS TRANSFERÊNCIAS E DO INGRESSO",
      secao: "Seção II — Das Transferências e do Ingresso",
    });
    expect(r.artigos[0]?.text).toBe("A.");
  });

  it("trocar de capítulo zera a seção anterior", () => {
    const r = parseNormas([page(1, "CAPÍTULO I", "DO A", "Seção I", "Do B", "Art. 1o X.", "CAPÍTULO II", "DO C", "Art. 2o Y.")]);
    expect(r.artigos[1]?.estrutura).toEqual({ capitulo: "CAPÍTULO II — DO C" });
  });

  it("remove cabeçalho e rodapé que se repetem, com o número da página mudando", () => {
    const pages = [1, 2, 3, 4].map((n) => page(n, "RESOLUÇÃO CS/IFB Nº 27/2016", `Art. ${n}o Texto do artigo ${n}.`, `Página ${n} de 4`));
    const { lines, removed } = stripPageFurniture(pages);
    expect(removed).toBe(8);
    expect(lines.map((l) => l.text)).toEqual([1, 2, 3, 4].map((n) => `Art. ${n}o Texto do artigo ${n}.`));
    const r = parseNormas(pages);
    expect(r.artigos.map((a) => a.text)).toEqual([1, 2, 3, 4].map((n) => `Texto do artigo ${n}.`));
  });

  it("não derruba linha de artigo parecida com número de página nem inciso curto no fim da página", () => {
    const pages = [1, 2, 3].map((n) => page(n, `Art. ${n}o Dispõe.`, "I - item;", `${n}`));
    const r = parseNormas(pages);
    expect(r.artigos).toHaveLength(3);
    expect(r.artigos.every((a) => a.children.length === 1)).toBe(true);
    expect(r.linhasRemovidas).toBe(3);
  });
});

describe("citação por artigo", () => {
  it("prioriza a flexão específica sem casar fragmentos de outras palavras", () => {
    const { artigos: [artigo] } = parseNormas([page(1,
      "Art. 1o A obra de arte passa por revisão anual:",
      "I - O relatório descreve as obras catalogadas;",
      "II - O departamento define o horário.",
    )]);
    const terms = queryTerms("Quais obras aparecem no relatório catalogado?").map(termVariants);
    const unit = pickScopedUnit(citableUnits(artigo!, 1), terms);
    expect(unit?.alvo).toEqual({ artigo: 1, inciso: "I", alinea: null });
  });

  it("formata a citação completa", () => {
    expect(formatCitation({ artigo: 42, paragrafo: "1", inciso: "II" })).toBe("Art. 42, §1º, II");
    expect(formatCitation({ artigo: 20, paragrafo: "único" })).toBe("Art. 20, parágrafo único");
    expect(formatCitation({ artigo: 12, paragrafo: "10", inciso: "II", alinea: "a" })).toBe("Art. 12, §10, II, a");
  });

  it("localiza o nó citado e devolve null para citação inexistente", () => {
    const r = parseNormas([page(1, "Art. 1o X.", "§ 1o Y:", "I - a;", "II - b;")]);
    expect(locate(r, { artigo: 1, paragrafo: "1", inciso: "II" })?.text).toBe("b;");
    expect(locate(r, { artigo: 1, paragrafo: "2" })).toBeNull();
    expect(locate(r, { artigo: 9 })).toBeNull();
  });

  it("converte algarismos romanos", () => {
    expect(["I", "IV", "IX", "XIV", "XL"].map(romanToInt)).toEqual([1, 4, 9, 14, 40]);
  });
});

const IFB_PDF = "data/ifb-odp-graduacao.pdf";

describe.skipIf(!existsSync(IFB_PDF))("parseNormas no regulamento real do IFB (npm run download)", () => {
  it("detecta os 105 artigos, em ordem, sem lacuna", async () => {
    const pages = await readPages(await openPdf(new Uint8Array(await readFile(IFB_PDF))));
    const r = parseNormas(pages);
    expect(r.artigos.map((a) => a.numero)).toEqual(Array.from({ length: 105 }, (_, i) => i + 1));
    expect(r.artigos.some((a) => a.flags.includes("lacuna"))).toBe(false);
    expect(locate(r, { artigo: 22, paragrafo: "2", inciso: "II" })?.text).toContain("matrícula mais recente");
    expect(locate(r, { artigo: 13, inciso: "VI" })?.children.map((c) => c.label)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
    expect(r.artigos[38]?.estrutura.secao).toBe("Seção II — Das Transferências e do Ingresso de Portador de Diploma");
  });
});
