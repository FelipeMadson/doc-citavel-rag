import { getPool, toVectorLiteral } from "./db";
import { embedOne } from "./embeddings";
import { reciprocalRankFusion } from "./rrf";
import { FULL_TEXT_SQL, VECTOR_PRIVATE_SQL, VECTOR_SQL } from "./search-sql";

export interface Candidate {
  id: number;
  docId: string;
  docTitle: string;
  page: number;
  section: string | null;
  content: string;
  cosine: number;
  rrf: number;
  /** Posição na lista textual e na vetorial (0 = ausente). */
  ranks: { text: number; vector: number };
}

interface Row {
  id: string | number;
  doc_id: string;
  doc_title: string;
  page: number;
  section: string | null;
  content: string;
  text_rank: number;
  cosine: number;
}

const STOPWORDS = new Set(
  "a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sob sobre e ou que qual quais quem como quando onde ser é são foi ao aos à às se seu sua seus suas meu minha mais menos muito já não sim há tem têm ter pode podem deve devem".split(
    " ",
  ),
);

/** Termos úteis da pergunta, sanitizados para uso seguro em to_tsquery. */
export function queryTerms(question: string): string[] {
  const words = question
    .toLowerCase()
    .normalize("NFC")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(words)].slice(0, 12);
}

/** tsquery em OR: 'dados | pessoais'. Vazia quando não sobra nenhum termo. */
export function buildTsQuery(question: string): string {
  return queryTerms(question).join(" | ");
}

/** Termo presente em mais que esta fração dos trechos da coleção não discrimina nada. */
const COMMON_TERM_RATIO = 0.1;

/**
 * Remove da consulta os termos que aparecem em boa parte do conjunto pesquisado (ex.: "trabalho
 * acadêmico" num manual de trabalhos acadêmicos), para o ranking textual seguir os termos raros.
 * Mantém a consulta original se sobrar menos de um termo. Funciona para qualquer PDF enviado.
 */
export async function discriminativeTerms(
  terms: string[],
  collection: "exemplos" | "minha",
  sessionHash: string | null,
): Promise<string[]> {
  if (terms.length < 2) return terms;
  const { rows } = await getPool().query<{ term: string; df: number; n: number }>(
    `SELECT t.term,
            count(*) FILTER (WHERE c.tsv @@ to_tsquery('portuguese', t.term))::int AS df,
            count(*)::int AS n
       FROM unnest($1::text[]) AS t(term), chunks c
      WHERE c.collection = $2 AND ($2 = 'exemplos' OR c.session_hash = $3)
      GROUP BY t.term`,
    [terms, collection, sessionHash],
  );
  const common = new Set(rows.filter((r) => r.n > 0 && r.df / r.n > COMMON_TERM_RATIO).map((r) => r.term));
  const kept = terms.filter((t) => !common.has(t));
  return kept.length > 0 ? kept : terms;
}

export interface SearchOptions {
  perList?: number;
  top?: number;
  rrfK?: number;
  /** Coleção consultada (padrão: exemplos). */
  collection?: "exemplos" | "minha";
  /** Hash da sessão do visitante; obrigatório para a coleção privada. */
  sessionHash?: string | null;
}

export async function hybridSearch(question: string, options: SearchOptions = {}): Promise<Candidate[]> {
  const { perList = 20, top = 5, rrfK = 60, collection = "exemplos", sessionHash = null } = options;
  if (collection === "minha" && !sessionHash) return [];
  const pool = getPool();
  const vector = toVectorLiteral(await embedOne(question));
  const tsQuery = (await discriminativeTerms(queryTerms(question), collection, sessionHash)).join(" | ");

  const [textRows, vectorRows] = await Promise.all([
    tsQuery
      ? pool.query<Row>(FULL_TEXT_SQL, [tsQuery, vector, perList, collection, sessionHash]).then((r) => r.rows)
      : Promise.resolve<Row[]>([]),
    pool
      .query<Row>(
        collection === "minha" ? VECTOR_PRIVATE_SQL : VECTOR_SQL,
        collection === "minha" ? [vector, perList, collection, sessionHash] : [vector, perList, collection],
      )
      .then((r) => r.rows),
  ]);

  const byId = new Map<number, Row>();
  const norm = (rows: Row[]) =>
    rows.map((r) => {
      const id = Number(r.id);
      byId.set(id, r);
      return { id };
    });

  const textList = norm(textRows);
  const vectorList = norm(vectorRows);
  const fused = reciprocalRankFusion([textList, vectorList], rrfK).slice(0, top);

  return fused.map((f) => {
    const row = byId.get(f.id) as Row;
    return {
      id: f.id,
      docId: row.doc_id,
      docTitle: row.doc_title,
      page: row.page,
      section: row.section,
      content: row.content,
      cosine: Number(row.cosine),
      rrf: f.rrf,
      ranks: { text: f.ranks[0] ?? 0, vector: f.ranks[1] ?? 0 },
    };
  });
}
