import { formatCitation, locate, type CitacaoAlvo, type NormaNode, type NormaParseada } from "./parser";

export interface Unidade {
  alvo: CitacaoAlvo;
  node: NormaNode;
}

/** Subunidades citáveis de um artigo (ou grupo): caput, parágrafos, incisos e alíneas. Norma transcrita entre aspas não é citável. */
export function citableUnits(artigo: NormaNode & { numero?: number }, numero: number): Unidade[] {
  const out: Unidade[] = [];
  if (artigo.text) out.push({ alvo: { artigo: numero }, node: artigo });
  const walk = (node: NormaNode, alvo: CitacaoAlvo) => {
    for (const child of node.children) {
      let next: CitacaoAlvo;
      if (child.kind === "paragrafo") next = { artigo: numero, paragrafo: child.label === "Parágrafo único" ? "único" : child.label.replace(/\D/g, "") };
      else if (child.kind === "inciso") next = { ...alvo, inciso: child.label, alinea: null };
      else if (child.kind === "alinea") next = { ...alvo, alinea: child.label };
      else continue;
      if (child.text) out.push({ alvo: next, node: child });
      walk(child, next);
    }
  };
  walk(artigo, { artigo: numero });
  return out;
}

/** A subunidade que mais casa com a pergunta; sem nenhum termo em comum, o caput (ou a primeira). */
export function pickUnit(units: Unidade[], terms: string[]): Unidade | null {
  let best: Unidade | null = null;
  let bestHits = -1;
  for (const u of units) {
    const lower = u.node.text.toLowerCase();
    const hits = terms.filter((t) => lower.includes(t)).length;
    if (hits > bestHits) {
      best = u;
      bestHits = hits;
    }
  }
  return best;
}

const flat = (t: string) => t.replace(/\s+/g, " ").trim();

/** Trecho contíguo do início da subunidade, cortado em fronteira de palavra. */
export function unitSnippet(text: string, maxChars: number): string {
  const t = flat(text);
  if (t.length <= maxChars) return t;
  const cut = t.slice(0, maxChars - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trimEnd()}…`;
}

export interface Destaque {
  inicio: number;
  fim: number;
}

const MIN_DESTAQUE_CHARS = 12;

/**
 * Oração (divisão por vírgula, ponto e vírgula, dois-pontos e ponto) do `snippet` com mais termos distintos da pergunta.
 * Offsets em caracteres do próprio `snippet` (`fim` exclusivo, sem a pontuação final). Determinístico; devolve `undefined`
 * quando nada se destaca: nenhum termo casa, há empate no topo ou a oração é o trecho inteiro.
 */
export function pickDestaque(snippet: string, terms: string[]): Destaque | undefined {
  if (terms.length === 0) return undefined;
  const scored: (Destaque & { hits: number })[] = [];
  for (const m of snippet.matchAll(/[^,;:.]+/g)) {
    const raw = m[0];
    const inicio = m.index + (raw.length - raw.trimStart().length);
    const fim = m.index + raw.trimEnd().length;
    if (fim - inicio < MIN_DESTAQUE_CHARS) continue;
    const words = new Set(snippet.slice(inicio, fim).toLowerCase().split(/[^\p{L}\p{N}]+/u));
    scored.push({ inicio, fim, hits: terms.filter((t) => words.has(t)).length });
  }
  scored.sort((a, b) => b.hits - a.hits || a.inicio - b.inicio);
  const [best, second] = scored;
  if (!best || best.hits < 1 || second?.hits === best.hits) return undefined;
  if (best.inicio === 0 && best.fim >= snippet.replace(/…$/, "").trimEnd().replace(/[.,;:]$/, "").length) return undefined;
  return { inicio: best.inicio, fim: best.fim };
}

/**
 * Confere uma citação por artigo contra a árvore do trecho, de forma independente de como foi escolhida:
 * o artigo/§/inciso/alínea citado precisa existir ali (via `locate`) e o texto citado precisa vir dele.
 */
export function validateCitation(root: NormaNode & { numero?: number }, alvo: CitacaoAlvo, snippet: string): boolean {
  const norma = { preambulo: null, artigos: [{ ...root, kind: "artigo", numero: alvo.artigo, estrutura: {} }], avisos: [], linhasRemovidas: 0 } as unknown as NormaParseada;
  const found = locate(norma, alvo);
  if (!found) return false;
  const cited = snippet.replace(/…$/, "").trim();
  return cited.length > 0 && flat(found.text).startsWith(cited);
}

export { formatCitation };
