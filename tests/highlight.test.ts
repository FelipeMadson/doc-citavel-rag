import { describe, expect, it } from "vitest";
import { formatExcerpt, normalize, splitAnswer, splitHighlight } from "../src/lib/highlight";

describe("formatExcerpt", () => {
  it("remove o número inicial e corta o fragmento numerado anexado pelo PDF", () => {
    expect(formatExcerpt("77. O encarregado deve atuar com eficiência. 42 da LGPD. 6. 2 Atribuições do encarregado. 78. De acordo com o § 2º do art.")).toBe(
      "O encarregado deve atuar com eficiência.",
    );
  });

  it("preserva referências legais no meio da frase e corta a frase incompleta", () => {
    expect(formatExcerpt("O art. 42 da LGPD disciplina a responsabilidade. O § 2º do art.")).toBe(
      "O art. 42 da LGPD disciplina a responsabilidade.",
    );
  });

  it("mantém frases completas e preserva um trecho curto sem pontuação", () => {
    expect(formatExcerpt("76. O controlador decide sobre o tratamento. O operador segue as instruções.")).toBe(
      "O controlador decide sobre o tratamento. O operador segue as instruções.",
    );
    expect(formatExcerpt("73. Trecho curto sem pontuação")).toBe("Trecho curto sem pontuação");
  });
});

describe("splitHighlight", () => {
  it("casa o trecho ignorando quebras de linha e espaços duplos", () => {
    const page = "Art. 3º O encarregado\n  atua como canal   de comunicação\nentre o controlador e a ANPD. Fim.";
    const result = splitHighlight(page, "atua como canal de comunicação entre o controlador e a ANPD.");
    expect(result?.match).toBe("atua como canal de comunicação entre o controlador e a ANPD.");
    expect(result?.before.endsWith("encarregado ")).toBe(true);
  });

  it("une palavras hifenizadas na quebra de linha e ignora maiúsculas", () => {
    const page = "6. ENCARREGADO PELO TRATAMENTO\nO controla-\ndor deve indicar o encarregado.";
    expect(splitHighlight(page, "o controlador deve indicar o encarregado.")?.match).toBe(
      "O controlador deve indicar o encarregado.",
    );
  });

  it("recorre às primeiras palavras quando o fim do trecho diverge", () => {
    const page = "Texto inicial. A reabertura de matrícula depende de requerimento no prazo do calendário acadêmico vigente.";
    expect(splitHighlight(page, "A reabertura de matrícula depende de requerimento XPTO diferente")?.match).toContain("reabertura");
  });

  it("devolve null quando nada casa", () => {
    expect(splitHighlight("abc def", "trecho totalmente ausente da página")).toBeNull();
  });
});

describe("splitAnswer", () => {
  it("troca marcadores longos por páginas citadas", () => {
    const parts = splitAnswer("Texto [Guia de Segurança, p. 22] e mais [p. 7].");
    expect(parts).toEqual(["Texto ", { title: "Guia de Segurança", page: 22 }, " e mais ", { title: undefined, page: 7 }, "."]);
  });

  it("mantém texto sem marcadores", () => {
    expect(splitAnswer("Sem citações")).toEqual(["Sem citações"]);
    expect(normalize("a­b  c")).toBe("ab c");
  });
});
