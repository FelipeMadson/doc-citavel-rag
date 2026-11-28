export interface RawPage {
  page: number;
  text: string;
}

/** Preenchido nos trechos por artigo: o artigo (ou o grupo de subunidades dele) como árvore, para citar e conferir. */
export interface NormaInfo {
  artigo: number;
  /** "Art. 22" ou "Art. 13 (I a V)". */
  label: string;
  node: import("./normas/parser").NormaNode;
}

export interface Chunk {
  page: number;
  section: string | null;
  position: number;
  content: string;
  /** Ausente nos trechos por página (fallback para textos sem estrutura normativa). */
  norma?: NormaInfo;
}

export interface ChunkOptions {
  maxChars: number;
  minChars: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { maxChars: 900, minChars: 120 };

const PAGE_NUMBER_LINE = /^(?:p[áa]g(?:ina)?\.?\s*)?\d{1,3}(?:\s*(?:de|\/)\s*\d{1,3})?$/i;
const NUMBERED_HEADING = /^\d+(?:\.\d+)*\.?\s+\p{L}[^.;,]{2,90}$/u;
// Parágrafo numerado ("48. Um importante ponto...") não é título: número alto ou frase que começa por artigo.
const NUMBERED_PARAGRAPH = /^(?:\d{3,}\.?|(?:[2-9]\d|1[1-9])\.)\s|^\d+\.\s+(?:um|uma|o|a|os|as|na|no|nos|nas|em|de|do|da|para|por|se|que|como)\s/iu;
const LEGAL_HEADING = /^(?:CAP[ÍI]TULO|SE[ÇC][ÃA]O|T[ÍI]TULO|SUBSE[ÇC][ÃA]O)\s+[IVXLC\d]+.*$/u;
const UPPERCASE_HEADING = /^[\p{Lu}\d][\p{Lu}\d ,\-–:()/]{4,80}$/u;

export function isHeading(line: string): boolean {
  const l = line.trim();
  if (l.length < 4 || l.length > 100) return false;
  if (NUMBERED_PARAGRAPH.test(l)) return LEGAL_HEADING.test(l) || UPPERCASE_HEADING.test(l);
  return NUMBERED_HEADING.test(l) || LEGAL_HEADING.test(l) || UPPERCASE_HEADING.test(l);
}

/**
 * Linhas que se repetem em boa parte das páginas (cabeçalho/rodapé corrente).
 * Servem só para limpar o texto antes de indexar; o texto bruto da página é preservado.
 */
export function detectRunningLines(pages: RawPage[], ratio = 0.4): Set<string> {
  if (pages.length < 4) return new Set();
  const counts = new Map<string, number>();
  for (const p of pages) {
    const seen = new Set(
      p.text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    );
    for (const line of seen) counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const limit = pages.length * ratio;
  return new Set([...counts].filter(([, n]) => n >= limit).map(([line]) => line));
}

function cleanLines(text: string, running: Set<string>): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !running.has(l) && !PAGE_NUMBER_LINE.test(l));
}

/** Junta linhas quebradas pelo PDF em parágrafos; títulos viram parágrafos próprios. */
function toParagraphs(lines: string[]): { text: string; heading: boolean }[] {
  const out: { text: string; heading: boolean }[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ text: buf, heading: false });
    buf = "";
  };
  for (const line of lines) {
    if (isHeading(line)) {
      flush();
      out.push({ text: line, heading: true });
      continue;
    }
    buf = buf ? `${buf} ${line}` : line;
    if (/[.:;!?]$/.test(line) && buf.length >= 200) flush();
  }
  flush();
  return out;
}

function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.match(/[^.!?;]+[.!?;]+\s*|[^.!?;]+$/g) ?? [text];
  const parts: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && cur.length + s.length > maxChars) {
      parts.push(cur.trim());
      cur = "";
    }
    cur += s;
    while (cur.length > maxChars * 1.5) {
      parts.push(cur.slice(0, maxChars).trim());
      cur = cur.slice(maxChars);
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export interface ChunkResult {
  chunks: Chunk[];
  section: string | null;
}

/** Divide uma página em trechos, herdando a seção corrente de páginas anteriores. */
export function chunkPage(
  page: RawPage,
  startSection: string | null,
  running: Set<string> = new Set(),
  options: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): ChunkResult {
  const chunks: Chunk[] = [];
  let section = startSection;
  let pending = "";
  let pendingSection = section;

  const emit = () => {
    const content = pending.trim();
    pending = "";
    if (!content) return;
    chunks.push({ page: page.page, section: pendingSection, position: chunks.length, content });
  };

  for (const para of toParagraphs(cleanLines(page.text, running))) {
    if (para.heading) {
      if (pending.length >= options.minChars) emit();
      section = para.text;
      if (!pending) pendingSection = section;
      pending = pending ? `${pending}\n${para.text}` : para.text;
      continue;
    }
    for (const piece of splitLong(para.text, options.maxChars)) {
      if (pending && pending.length + piece.length > options.maxChars) {
        emit();
        pendingSection = section;
      }
      if (!pending) pendingSection = section;
      pending = pending ? `${pending}\n${piece}` : piece;
    }
  }
  emit();
  return { chunks, section };
}

export function chunkDocument(pages: RawPage[], options: ChunkOptions = DEFAULT_CHUNK_OPTIONS): Chunk[] {
  const running = detectRunningLines(pages);
  const all: Chunk[] = [];
  let section: string | null = null;
  for (const page of pages) {
    const result = chunkPage(page, section, running, options);
    all.push(...result.chunks);
    section = result.section;
  }
  return all;
}

/** Texto enviado ao modelo de embedding: o título da seção dá contexto a trechos que não o repetem. */
export function embeddingText(chunk: Chunk): string {
  if (!chunk.section || chunk.content.startsWith(chunk.section)) return chunk.content;
  return `${chunk.section}
${chunk.content}`;
}
