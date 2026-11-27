import { getPool, toVectorLiteral } from "./db";
import { embedOne } from "./embeddings";
import { reciprocalRankFusion } from "./rrf";
import { FULL_TEXT_SQL, VECTOR_SQL } from "./search-sql";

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

export interface SearchOptions {
  perList?: number;
  top?: number;
  rrfK?: number;
}

export async function hybridSearch(question: string, options: SearchOptions = {}): Promise<Candidate[]> {
  const { perList = 20, top = 5, rrfK = 60 } = options;
  const pool = getPool();
  const vector = toVectorLiteral(await embedOne(question));
  const tsQuery = buildTsQuery(question);

  const [textRows, vectorRows] = await Promise.all([
    tsQuery
      ? pool.query<Row>(FULL_TEXT_SQL, [tsQuery, vector, perList]).then((r) => r.rows)
      : Promise.resolve<Row[]>([]),
    pool.query<Row>(VECTOR_SQL, [vector, perList]).then((r) => r.rows),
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
