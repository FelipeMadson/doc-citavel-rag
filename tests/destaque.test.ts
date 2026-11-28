import { describe, expect, it } from "vitest";
import { pickDestaque } from "@/lib/normas/cite";
import { queryTerms } from "@/lib/search";

const ART17 =
  "O ano letivo terá, no mínimo, 100 dias letivos de trabalho acadêmico efetivo, excluído o período reservado aos exames finais.";

describe("pickDestaque", () => {
  it("marca a oração com mais termos da pergunta, em offsets do snippet", () => {
    const d = pickDestaque(ART17, queryTerms("Quantos dias letivos de trabalho acadêmico efetivo o ano tem?"));
    expect(d).toBeDefined();
    expect(ART17.slice(d!.inicio, d!.fim)).toBe("100 dias letivos de trabalho acadêmico efetivo");
  });

  it("omite quando nenhum termo casa", () => {
    expect(pickDestaque(ART17, queryTerms("estacionamento do campus"))).toBeUndefined();
    expect(pickDestaque(ART17, [])).toBeUndefined();
  });

  it("casa palavra inteira, não pedaço de palavra", () => {
    expect(pickDestaque("A prova final ocorre em março, o estudante pode estudar em casa.", ["tuda"])).toBeUndefined();
    expect(pickDestaque("A prova final ocorre em março, o estudante pode estudar em casa.", ["março"])).toBeDefined();
  });

  it("omite quando duas orações empatam", () => {
    expect(pickDestaque("A matrícula é anual, a matrícula é obrigatória.", ["matrícula"])).toBeUndefined();
  });

  it("omite quando a oração é o trecho inteiro", () => {
    expect(pickDestaque("O estudante deve cumprir a carga horária.", ["carga"])).toBeUndefined();
  });

  it("é determinístico", () => {
    const t = queryTerms("dias letivos efetivo");
    expect(pickDestaque(ART17, t)).toEqual(pickDestaque(ART17, t));
  });
});
