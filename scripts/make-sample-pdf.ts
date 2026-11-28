import { writeFileSync } from "node:fs";
import { buildPdf } from "../tests/helpers/pdf";

// Gera um regulamento fictício de 3 páginas (fora do corpus) para a prova por curl.
const out = process.argv[2] ?? "amostra-regulamento.pdf";
writeFileSync(
  out,
  buildPdf([
    ["REGULAMENTO DA BIBLIOTECA DO CAMPUS ALFA", "Art. 1 O prazo de emprestimo de livros e de quatorze dias corridos."],
    ["Art. 2 A renovacao pode ser feita duas vezes, desde que nao haja reserva.", "Art. 3 O atraso gera multa de dois reais por dia."],
    ["Art. 4 Os armarios guarda-volumes devem ser esvaziados diariamente ate as vinte e duas horas."],
  ]),
);
console.info(`PDF de amostra salvo em ${out}`);
