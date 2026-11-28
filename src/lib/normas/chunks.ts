import type { Chunk, RawPage } from "../chunking";
import { parseNormas, type Artigo, type NormaNode, type NormaParseada } from "./parser";

/** O modelo de embedding lê só ~128 tokens (≈ 500 caracteres); acima disto o artigo vira grupos de subunidades para o fim dele não ficar sem vetor. */
export const MAX_ARTIGO_CHARS = 700;

const MIN_ARTIGOS = 5;

/** Texto de um nó e dos filhos, uma subunidade por linha, na forma em que aparece na norma. */
export function renderNode(node: NormaNode, root = true): string {
  const head =
    node.kind === "artigo"
      ? `${node.label}. ${node.text}`
      : node.kind === "paragrafo"
        ? `${node.label} ${node.text}`
        : node.kind === "inciso"
          ? `${node.label} - ${node.text}`
          : node.kind === "alinea"
            ? `${node.label}) ${node.text}`
            : `Citação: “${node.text}”`;
  const own = head.trim();
  return [own, ...node.children.map((c) => renderNode(c, false))].filter(Boolean).join("\n").trim() || (root ? "" : own);
}

/** O texto é uma norma com artigos em sequência (não um manual que só cita "Art. 5º")? */
export function isNormative(norma: NormaParseada, pages: RawPage[]): boolean {
  if (norma.artigos.length < MIN_ARTIGOS) return false;
  const clean = norma.artigos.filter((a) => !a.flags.includes("lacuna")).length;
  const total = pages.reduce((n, p) => n + p.text.length, 0);
  const inArtigos = norma.artigos.reduce((n, a) => n + renderNode(a).length, 0);
  return clean / norma.artigos.length >= 0.8 && inArtigos >= total * 0.5;
}

function range(nodes: NormaNode[]): { start: number; end: number } {
  return { start: Math.min(...nodes.map((n) => n.pageStart)), end: Math.max(...nodes.map((n) => n.pageEnd)) };
}

function path(a: Artigo): string | null {
  const parts = [a.estrutura.titulo, a.estrutura.capitulo, a.estrutura.secao, a.estrutura.subsecao].filter(Boolean);
  return parts.length ? parts.join(" › ") : null;
}

/** Rótulo do grupo: "Art. 13 (I a V)", "Art. 22 (§ 1º a § 3º)" ou "Art. 5" para o artigo inteiro. */
function groupLabel(a: Artigo, group: NormaNode[], whole: boolean): string {
  if (whole || group.length === 0) return a.label;
  const first = group[0] as NormaNode;
  const last = group[group.length - 1] as NormaNode;
  return `${a.label} (${first === last ? first.label : `${first.label} a ${last.label}`})`;
}

/** Um trecho por artigo; artigo longo vira grupos de subunidades, cada um com o caput só no primeiro. */
export function artigoChunks(a: Artigo): { label: string; node: Artigo; content: string; page: number }[] {
  const whole = renderNode(a);
  if (whole.length <= MAX_ARTIGO_CHARS || a.children.length < 2) {
    return [{ label: a.label, node: a, content: whole, page: a.pageStart }];
  }
  const groups: NormaNode[][] = [[]];
  let size = a.text.length;
  for (const child of a.children) {
    const len = renderNode(child).length;
    const current = groups[groups.length - 1] as NormaNode[];
    if (current.length > 0 && size + len > MAX_ARTIGO_CHARS) {
      groups.push([]);
      size = 0;
    }
    (groups[groups.length - 1] as NormaNode[]).push(child);
    size += len;
  }
  return groups.map((group, i) => {
    const node: Artigo = { ...a, text: i === 0 ? a.text : "", children: group };
    const r = range(i === 0 ? [a, ...group] : group);
    node.pageStart = r.start;
    node.pageEnd = r.end;
    const body = renderNode(node);
    const content = i === 0 ? body : `${a.label} (continuação)\n${body}`;
    return { label: groupLabel(a, group, false), node, content, page: i === 0 ? a.pageStart : (group[0] as NormaNode).pageStart };
  });
}

/**
 * Divide o texto por artigo quando ele é uma norma; devolve null caso contrário, para o chamador
 * usar o chunking por página/parágrafo. O caminho Capítulo › Seção fica em `section`.
 */
export function chunkNormas(pages: RawPage[]): Chunk[] | null {
  const norma = parseNormas(pages);
  if (!isNormative(norma, pages)) return null;
  // Ementa e considerandos antes do Art. 1º não entram: não há artigo a citar neles e atraem perguntas fora do texto da norma.
  const chunks: Chunk[] = [];
  for (const a of norma.artigos) {
    for (const part of artigoChunks(a)) {
      chunks.push({
        page: part.page,
        section: path(a),
        position: 0,
        content: part.content,
        norma: { artigo: a.numero, label: part.label, node: part.node },
      });
    }
  }
  return chunks.map((c, i) => ({ ...c, position: i }));
}
