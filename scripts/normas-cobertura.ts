import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { openPdf, readPages } from "../src/lib/ingest";
import { loadQuestions } from "../eval/perguntas";
import { locate, parseNormas, type NormaNode } from "../src/lib/normas/parser";

/**
 * Cobertura do parser hierárquico sobre o regulamento do IFB.
 * Total real: o texto termina em "Art. 105" e a numeração é contínua (conferido lendo o PDF inteiro).
 * A citação do "Art. 179" do Regimento, transcrita dentro do Art. 104, não conta como artigo da norma.
 */
const DOCS = [
  { id: "IFB (regulamento de graduação)", pdf: "data/ifb-odp-graduacao.pdf", total: 105, gabarito: true },
  // Regimento Geral do IFCE: 129 artigos contínuos ("Art.129" é o último), cabeçalho e rodapé reais em todas as páginas.
  { id: "IFCE (Regimento Geral)", pdf: "data/ifce-regimento-geral.pdf", total: 129, gabarito: false },
];

function count(node: NormaNode, kind: NormaNode["kind"]): number {
  return node.children.reduce((n, c) => n + count(c, kind), node.kind === kind ? 1 : 0);
}

async function cobertura(doc: (typeof DOCS)[number]) {
  const { pdf: PDF, total: TOTAL_REAL_ARTIGOS } = doc;
  console.log(`
=== ${doc.id} ===`);
  if (!existsSync(PDF)) throw new Error(`Falta ${PDF}. Rode npm run download.`);
  const pages = await readPages(await openPdf(new Uint8Array(await readFile(PDF))));
  const norma = parseNormas(pages);
  const numeros = norma.artigos.map((a) => a.numero);
  const certos = new Set(numeros.filter((n) => n >= 1 && n <= TOTAL_REAL_ARTIGOS));
  const semTexto = norma.artigos.filter((a) => a.text.length < 10 && a.children.length === 0);

  const totais = { paragrafo: 0, inciso: 0, alinea: 0 };
  for (const a of norma.artigos) for (const k of Object.keys(totais) as (keyof typeof totais)[]) totais[k] += count(a, k);

  console.log(`Artigos detectados: ${certos.size}/${TOTAL_REAL_ARTIGOS} (${((certos.size / TOTAL_REAL_ARTIGOS) * 100).toFixed(1)}%), ${numeros.length - certos.size} sobrando`);
  console.log(`Artigos sem texto nem filhos: ${semTexto.length}`);
  console.log(`Nós: ${totais.paragrafo} parágrafos, ${totais.inciso} incisos, ${totais.alinea} alíneas; ${norma.linhasRemovidas} linhas de cabeçalho/rodapé removidas`);
  console.log(`Artigos com estrutura (capítulo e seção): ${norma.artigos.filter((a) => a.estrutura.capitulo).length}/${norma.artigos.length} com capítulo, ${norma.artigos.filter((a) => a.estrutura.secao).length} com seção`);
  console.log(`Avisos do parser (${norma.avisos.length}):`);
  for (const w of norma.avisos) console.log(`  - ${w}`);

  if (!doc.gabarito) {
    if (certos.size !== TOTAL_REAL_ARTIGOS) process.exitCode = 1;
    return;
  }
  // Gabarito do eval: o artigo, o parágrafo e o inciso existem e ocupam a página declarada?
  let achados = 0;
  let naPagina = 0;
  const falhas: string[] = [];
  const questoes = (await loadQuestions()).filter((q) => q.gabarito);
  for (const q of questoes) {
    const g = q.gabarito as NonNullable<typeof q.gabarito>;
    // "I-IX" é um intervalo de incisos do caput; o artigo basta.
    const inciso = g.inciso && /^[IVXLC]+$/.test(g.inciso) ? g.inciso : null;
    const alvo = locate(norma, { artigo: g.artigo, paragrafo: g.paragrafo, inciso });
    if (!alvo) {
      falhas.push(`${q.id}: Art. ${g.artigo}${g.paragrafo ? ` §${g.paragrafo}` : ""}${inciso ? ` ${inciso}` : ""} não encontrado`);
      continue;
    }
    achados++;
    if (g.paginas.some((p) => p >= alvo.pageStart && p <= alvo.pageEnd)) naPagina++;
    else falhas.push(`${q.id}: ${alvo.label} ocupa p.${alvo.pageStart}-${alvo.pageEnd}, gabarito diz ${g.paginas.join("/")}`);
  }
  console.log(`\nGabarito x parser: ${achados}/${questoes.length} citações localizadas, ${naPagina}/${questoes.length} na página declarada`);
  for (const f of falhas) console.log(`  - ${f}`);
  if (certos.size !== TOTAL_REAL_ARTIGOS || falhas.length > 0) process.exitCode = 1;
}

async function main() {
  for (const d of DOCS) await cobertura(d);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
