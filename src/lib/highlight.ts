/** Normaliza para comparação: junta hifenização de fim de linha, remove hífen suave e colapsa espaços. */
export function normalize(value: string): string {
  return value
    .replace(/­/g, "")
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** Limpa recortes do PDF para exibição, preservando a citação original usada no leitor. */
export function formatExcerpt(snippet: string): string {
  const excerpt = normalize(snippet).replace(/^\d{1,3}\.\s+(?=\p{L})/u, "");
  const endings = excerpt.matchAll(/[.!?](?=\s|$)/g);
  let end = 0;
  for (const match of endings) {
    const boundary = match.index + 1;
    if (/(?:\b(?:art|arts|inc|al|p|pp|n|ex)\.|\d\.)$/iu.test(excerpt.slice(0, boundary))) continue;
    end = boundary;
    // O extrator pode anexar um fragmento numerado do parágrafo ou da seção seguinte.
    if (/^\s+\d{1,3}(?:\.\s|\s+(?:da|do|das|dos)\b)/iu.test(excerpt.slice(end))) break;
  }
  return end ? excerpt.slice(0, end) : excerpt;
}

export interface Split {
  before: string;
  match: string;
  after: string;
}

/**
 * Localiza o trecho citado no texto da página. Tenta o trecho inteiro, depois cada frase e, por fim,
 * as primeiras palavras, sempre sobre o texto normalizado e sem diferenciar maiúsculas.
 */
export function splitHighlight(text: string, snippet: string): Split | null {
  const flat = normalize(text);
  const haystack = flat.toLowerCase();
  const excerpt = normalize(snippet.replace(/…$/, ""));
  const sentences = excerpt.match(/[^.!?;]+[.!?;]+|[^.!?;]+$/g) ?? [];
  const words = excerpt.split(" ");
  const needles = [excerpt, ...sentences, words.slice(0, 8).join(" "), words.slice(0, 5).join(" ")];
  for (const raw of needles) {
    const needle = raw.trim();
    if (needle.length < 16) continue;
    const start = haystack.indexOf(needle.toLowerCase());
    if (start >= 0) {
      return { before: flat.slice(0, start), match: flat.slice(start, start + needle.length), after: flat.slice(start + needle.length) };
    }
  }
  return null;
}

export interface Marker {
  title?: string;
  page: number;
}

/** Divide a resposta em texto e marcadores de citação `[n]`, `[Título, p. N]` ou `[p. N]`. */
export function splitAnswer(answer: string): (string | Marker)[] {
  const parts: (string | Marker)[] = [];
  let last = 0;
  for (const m of answer.matchAll(/\[(?:([^\][]*?),\s*)?p\.\s*(\d+)\]/g)) {
    if (m.index > last) parts.push(answer.slice(last, m.index));
    parts.push({ title: m[1]?.trim(), page: Number(m[2]) });
    last = m.index + m[0].length;
  }
  if (last < answer.length) parts.push(answer.slice(last));
  return parts;
}
