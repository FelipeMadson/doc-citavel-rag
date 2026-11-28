import type { RawPage } from "../chunking";

/**
 * Protótipo de parser hierárquico para normas brasileiras: Título, Capítulo, Seção, Art., §, inciso e alínea.
 * Trabalha sobre o texto por página que já sai da extração (RawPage) e devolve cada artigo com a
 * estrutura em que está e o intervalo de páginas que ocupa, para a citação por artigo ("Art. 42, §1º, II").
 *
 * Decisões de projeto:
 * - Só linhas que começam com a marca estrutural abrem um nó; "art. 30, §5º" no meio da frase é referência.
 * - Cada nível exige numeração em sequência. É isso que separa "Art. 10." de uma linha quebrada que
 *   começa com "Art. 1º do Decreto…" e que impede um "I - …" solto de virar inciso.
 * - O texto corre em fluxo contínuo entre páginas: inciso, alínea e título de seção quebrados na
 *   virada de página continuam no nó certo.
 */

export type NodeKind = "artigo" | "paragrafo" | "inciso" | "alinea" | "citacao";

export interface NormaNode {
  kind: NodeKind;
  /** "Art. 12", "§ 1º", "Parágrafo único", "II", "a". */
  label: string;
  text: string;
  pageStart: number;
  pageEnd: number;
  children: NormaNode[];
  /** Sinais de que a leitura não foi limpa: "lacuna" (numeração pulou), "simbolo-inferido" (§ ausente no PDF). */
  flags: string[];
}

export interface Estrutura {
  titulo?: string;
  capitulo?: string;
  secao?: string;
  subsecao?: string;
}

export interface Artigo extends NormaNode {
  kind: "artigo";
  numero: number;
  estrutura: Estrutura;
}

export interface NormaParseada {
  /** Texto antes do Art. 1º (considerandos, ementa). */
  preambulo: { text: string; pageStart: number; pageEnd: number } | null;
  artigos: Artigo[];
  avisos: string[];
  /** Linhas descartadas como cabeçalho, rodapé ou número de página. */
  linhasRemovidas: number;
}

interface Line {
  page: number;
  text: string;
}

const PAGE_NUMBER = /^(?:[-–]\s*)?(?:p[áa]g(?:ina)?\.?\s*)?\d{1,3}(?:\s*(?:de|\/)\s*\d{1,3})?(?:\s*[-–])?$/i;
const ORD = "[oº°]";
const ARTIGO = new RegExp(`^[.\\s]*Art\\.?\\s*(\\d{1,3})\\s*(?:${ORD}(?![\\p{L}\\d])|\\.|[-–])?\\s*(.*)$`, "u");
const PARAGRAFO = new RegExp(`^§\\s*(\\d{1,3})\\s*(?:${ORD}(?![\\p{L}\\d])|\\.)?\\s*[-–.]?\\s*(.*)$`, "u");
const PARAGRAFO_UNICO = /^Par\p{L}{2,6}fo\s+[úu]nico\s*[.\-–:]?\s*(.*)$/iu;
// Alguns PDFs perdem o "§": "1o O prazo máximo…". Só vale se for o parágrafo esperado na sequência.
const PARAGRAFO_SEM_SIMBOLO = new RegExp(`^(\\d{1,2})${ORD}\\s+(\\p{Lu}.*)$`, "u");
// "I - texto" (IFB) ou "I. texto" (IFCE); a numeração em sequência é o que impede um "I." solto de virar inciso.
const INCISO = /^["“”']?\s*([IVXLC]{1,6})\s*(?:[-–—]|\.(?=\s))\s*(.*)$/u;
const ALINEA = /^([a-z])\)\s+(.*)$/u;
const ESTRUTURAL = /^(T[ÍI]TULO|CAP[ÍI]TULO|SE[ÇC][ÃA]O|SUBSE[ÇC][ÃA]O)\s+([IVXLC]+|[ÚU]NIC[OA])\s*(?:[-–—.:]\s*(.*))?$/iu;

// Norma transcrita entre aspas dentro de outra ("O art. 179 passa a vigorar com a redação: "Art. 179. …").
/** Ato que começa depois do articulado (resolução que aprova o regimento, anexo). Só vale depois do primeiro artigo e fora de citação. */
const FIM_ARTICULADO = /^(?:RESOLVE:?\s*$|RESOLUÇÃO(?![\p{L}]).*?N[ºo°]\s*\d)/u;
const ABRE_CITACAO = /["“]\s*Art\.?\s*\d/;
const FECHA_CITACAO = /\S["”]\s*$/;

const ROMANOS: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

export function romanToInt(roman: string): number {
  let total = 0;
  for (let i = 0; i < roman.length; i++) {
    const value = ROMANOS[roman[i] as string] ?? 0;
    const next = ROMANOS[roman[i + 1] as string] ?? 0;
    total += value < next ? -value : value;
  }
  return total;
}

function furnitureKey(line: string): string {
  return line.toLowerCase().replace(/\d+/g, "#");
}

/** Remove rodapé e cabeçalho: linhas nas pontas da página que se repetem (com o número da página variando). */
export function stripPageFurniture(pages: RawPage[]): { lines: Line[]; removed: number } {
  const edge = (lines: string[], i: number) => i < 2 || i >= lines.length - 2;
  const split = pages.map((p) => ({
    page: p.page,
    lines: p.text
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean),
  }));
  const counts = new Map<string, number>();
  for (const p of split) {
    const keys = new Set(p.lines.filter((_, i) => edge(p.lines, i)).map(furnitureKey));
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const limit = Math.max(3, pages.length * 0.5);
  const lines: Line[] = [];
  let removed = 0;
  for (const p of split) {
    p.lines.forEach((text, i) => {
      const furniture =
        edge(p.lines, i) &&
        !ARTIGO.test(text) &&
        !PARAGRAFO.test(text) &&
        !INCISO.test(text) &&
        !ALINEA.test(text) &&
        (PAGE_NUMBER.test(text) || (text.length <= 100 && (counts.get(furnitureKey(text)) ?? 0) >= limit));
      if (furniture) removed++;
      else lines.push({ page: p.page, text });
    });
  }
  return { lines, removed };
}

function onlyUppercase(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, "");
  return letters.length > 0 && letters === letters.toUpperCase();
}

function ordinal(n: number): string {
  return n <= 9 ? `${n}º` : `${n}`;
}

type Nivel = keyof Estrutura;

function nivelDe(palavra: string): Nivel {
  const w = palavra.toUpperCase();
  if (w.startsWith("T")) return "titulo";
  if (w.startsWith("CAP")) return "capitulo";
  if (w.startsWith("SUB")) return "subsecao";
  return "secao";
}

export function parseNormas(pages: RawPage[]): NormaParseada {
  const { lines, removed } = stripPageFurniture(pages);
  const avisos: string[] = [];
  const artigos: Artigo[] = [];
  const preambulo = { parts: [] as string[], pageStart: 0, pageEnd: 0 };
  const estrutura: Estrutura = {};
  let pending: { nivel: Nivel; prefix: string; title: string; open: boolean } | null = null;

  let art: Artigo | null = null;
  let par: NormaNode | null = null;
  let inc: NormaNode | null = null;
  let ali: NormaNode | null = null;
  let lastPar = 0;
  let lastInc = 0;
  let lastAli = 0;
  let citacao: NormaNode | null = null;

  const append = (target: NormaNode, text: string) => {
    target.text = target.text ? `${target.text} ${text}`.trim() : text.trim();
  };
  const limpaAspas = (t: string) => t.replace(/^["“]\s*/, "").replace(/(?<=\S)["”]\s*$/, "");
  /** Texto que cabe ao nó; se abrir uma norma transcrita entre aspas, o resto vira um nó "citacao" filho dele. */
  const feed = (owner: NormaNode, text: string, page: number) => {
    const open = ABRE_CITACAO.exec(text);
    if (!open) return append(owner, text);
    if (open.index > 0) append(owner, text.slice(0, open.index));
    citacao = node("citacao", "Citação", limpaAspas(text.slice(open.index)), page);
    owner.children.push(citacao);
    if (FECHA_CITACAO.test(text)) citacao = null;
  };
  const touch = (page: number) => {
    for (const n of [art, par, inc, ali]) if (n) n.pageEnd = Math.max(n.pageEnd, page);
  };
  const node = (kind: NodeKind, label: string, text: string, page: number, flags: string[] = []): NormaNode => ({
    kind,
    label,
    text: text.trim(),
    pageStart: page,
    pageEnd: page,
    children: [],
    flags,
  });
  const setEstrutura = () => {
    if (!pending) return;
    estrutura[pending.nivel] = pending.title ? `${pending.prefix} — ${pending.title}` : pending.prefix;
  };

  // O timbre do ato seguinte ("INSTITUTO FEDERAL…" em caixa alta) vem antes do "RESOLUÇÃO…": olha até 2 linhas à frente na mesma página.
  const abreFim = (i: number): boolean => {
    for (let k = i; k <= i + 2 && lines[k]?.page === lines[i]?.page; k++) {
      if (FIM_ARTICULADO.test(lines[k]?.text ?? "")) return true;
      if (!onlyUppercase(lines[k]?.text ?? "")) return false;
    }
    return false;
  };

  for (const [i, { page, text }] of lines.entries()) {
    if (art && !citacao && abreFim(i)) {
      avisos.push(`Fim do articulado na p. ${page}: "${text.slice(0, 50)}"; o que vem depois não é artigo da norma.`);
      break;
    }
    // Título de capítulo/seção que vem na linha seguinte (inclusive na página seguinte).
    if (pending?.open) {
      const startsNode = ARTIGO.test(text) || ESTRUTURAL.test(text) || PARAGRAFO.test(text);
      const multiline = pending.nivel === "capitulo" || pending.nivel === "titulo";
      const continues = multiline ? onlyUppercase(text) : pending.title === "";
      if (!startsNode && continues) {
        pending.title = pending.title ? `${pending.title} ${text}` : text;
        setEstrutura();
        if (!multiline) pending.open = false;
        continue;
      }
      pending.open = false;
    }

    if (citacao && art) {
      append(citacao, limpaAspas(text));
      if (FECHA_CITACAO.test(text)) citacao = null;
      touch(page);
      continue;
    }

    const estr = ESTRUTURAL.exec(text);
    if (estr && /^\p{Lu}/u.test(text)) {
      const nivel = nivelDe(estr[1] as string);
      if (nivel === "titulo") for (const k of ["capitulo", "secao", "subsecao"] as const) delete estrutura[k];
      if (nivel === "capitulo") for (const k of ["secao", "subsecao"] as const) delete estrutura[k];
      if (nivel === "secao") delete estrutura.subsecao;
      const nome = (estr[1] as string).toUpperCase().replace("CAPITULO", "CAPÍTULO");
      pending = { nivel, prefix: `${nome} ${(estr[2] as string).toUpperCase()}`, title: estr[3] ?? "", open: true };
      if (nivel === "secao" || nivel === "subsecao") pending.prefix = `${nome[0]}${nome.slice(1).toLowerCase()} ${(estr[2] as string).toUpperCase()}`;
      setEstrutura();
      art = par = inc = ali = null;
      continue;
    }

    const am = ARTIGO.exec(text);
    if (am && text.includes("Art")) {
      const n = Number(am[1]);
      const last = artigos.length ? (artigos[artigos.length - 1] as Artigo).numero : 0;
      if (n === last + 1 || (n > last && n <= last + 5)) {
        const flags: string[] = [];
        if (n !== last + 1) {
          flags.push("lacuna");
          avisos.push(`Art. ${last + 1} a ${n - 1} ausente(s) antes do Art. ${n} (p. ${page}).`);
        }
        art = { ...node("artigo", `Art. ${n}`, "", page, flags), kind: "artigo", numero: n, estrutura: { ...estrutura } };
        artigos.push(art);
        citacao = null;
        feed(art, am[2] ?? "", page);
        par = inc = ali = null;
        lastPar = lastInc = lastAli = 0;
        continue;
      }
    }

    if (art) {
      const pu = PARAGRAFO_UNICO.exec(text);
      const pm = PARAGRAFO.exec(text);
      const ps = PARAGRAFO_SEM_SIMBOLO.exec(text);
      const newPar =
        pu && lastPar === 0
          ? { label: "Parágrafo único", rest: pu[1] ?? "", flags: [] as string[] }
          : pm && Number(pm[1]) === lastPar + 1
            ? { label: `§ ${ordinal(Number(pm[1]))}`, rest: pm[2] ?? "", flags: [] as string[] }
            : ps && Number(ps[1]) === lastPar + 1
              ? { label: `§ ${ordinal(Number(ps[1]))}`, rest: ps[2] ?? "", flags: ["simbolo-inferido"] }
              : null;
      if (newPar) {
        lastPar = pu ? 1 : lastPar + 1;
        par = node("paragrafo", newPar.label, "", page, newPar.flags);
        art.children.push(par);
        feed(par, newPar.rest, page);
        inc = ali = null;
        lastInc = lastAli = 0;
        if (newPar.flags.length) avisos.push(`${art.label}, ${newPar.label}: "§" ausente no PDF, inferido pela sequência (p. ${page}).`);
        touch(page);
        continue;
      }

      const im = INCISO.exec(text);
      if (im) {
        const v = romanToInt(im[1] as string);
        if (v === lastInc + 1 || (lastInc > 0 && v > lastInc && v <= lastInc + 2)) {
          const flags = v === lastInc + 1 ? [] : ["lacuna"];
          if (flags.length) avisos.push(`${art.label}${par ? `, ${par.label}` : ""}: inciso ${im[1]} segue o inciso ${lastInc}; falta o ${lastInc + 1} (p. ${page}).`);
          inc = node("inciso", im[1] as string, "", page, flags);
          (par ?? art).children.push(inc);
          feed(inc, im[2] ?? "", page);
          ali = null;
          lastInc = v;
          lastAli = 0;
          touch(page);
          continue;
        }
      }

      const lm = ALINEA.exec(text);
      if (lm && inc && (lm[1] as string).charCodeAt(0) - 96 === lastAli + 1) {
        ali = node("alinea", lm[1] as string, "", page);
        inc.children.push(ali);
        feed(ali, lm[2] ?? "", page);
        lastAli++;
        touch(page);
        continue;
      }

      feed(ali ?? inc ?? par ?? art, text, page);
      touch(page);
      continue;
    }

    // Antes do Art. 1º.
    if (!preambulo.pageStart) preambulo.pageStart = page;
    preambulo.pageEnd = page;
    preambulo.parts.push(text);
  }

  return {
    preambulo: preambulo.parts.length ? { text: preambulo.parts.join(" "), pageStart: preambulo.pageStart, pageEnd: preambulo.pageEnd } : null,
    artigos,
    avisos,
    linhasRemovidas: removed,
  };
}

export interface CitacaoAlvo {
  artigo: number;
  /** "1", "2"… ou "único". */
  paragrafo?: string | null;
  inciso?: string | null;
  alinea?: string | null;
}

/** "Art. 42, §1º, II, a". */
export function formatCitation(alvo: CitacaoAlvo): string {
  const parts = [`Art. ${alvo.artigo}`];
  if (alvo.paragrafo) parts.push(alvo.paragrafo === "único" ? "parágrafo único" : `§${ordinal(Number(alvo.paragrafo))}`);
  if (alvo.inciso) parts.push(alvo.inciso);
  if (alvo.alinea) parts.push(alvo.alinea);
  return parts.join(", ");
}

/** Acha o nó citado (artigo, parágrafo, inciso, alínea). */
export function locate(norma: NormaParseada, alvo: CitacaoAlvo): NormaNode | null {
  let current: NormaNode | undefined = norma.artigos.find((a) => a.numero === alvo.artigo);
  if (current && alvo.paragrafo) {
    const label = alvo.paragrafo === "único" ? "Parágrafo único" : `§ ${ordinal(Number(alvo.paragrafo))}`;
    current = current.children.find((c) => c.kind === "paragrafo" && c.label === label);
  }
  if (current && alvo.inciso) current = current.children.find((c) => c.kind === "inciso" && c.label === alvo.inciso);
  if (current && alvo.alinea) current = current.children.find((c) => c.kind === "alinea" && c.label === alvo.alinea);
  return current ?? null;
}
