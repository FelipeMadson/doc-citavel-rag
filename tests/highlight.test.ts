import { describe, expect, it } from "vitest";
import { normalize, splitAnswer, splitHighlight } from "../src/lib/highlight";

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
