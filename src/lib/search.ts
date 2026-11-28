import type { Pool } from "pg";
import { getPool, toVectorLiteral } from "./db";
import { embedOne } from "./embeddings";
import type { NormaNode } from "./normas/parser";
import { reciprocalRankFusion } from "./rrf";
import { FULL_TEXT_SQL, VECTOR_FORCED_SQL, VECTOR_EXACT_SQL, VECTOR_SQL } from "./search-sql";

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
  /** O título da seção do trecho contém um termo (discriminativo) da pergunta. */
  sectionHit?: boolean;
  /** O trecho contém todos os termos discriminativos da pergunta (útil em consultas curtas). */
  allTerms?: boolean;
  /** Termos da pergunta que não existem em nenhum trecho da coleção pesquisada (ex.: "futebol" num manual). */
  missingTerms?: string[];
  /** Consulta restrita explicitamente a um documento. */
  documentScoped?: boolean;
  /** Só nos trechos por artigo. */
  norma?: { artigo: number; label: string; node: NormaNode };
}

interface Row {
  id: string | number;
  doc_id: string;
  doc_title: string;
  page: number;
  section: string | null;
  content: string;
  artigo: number | null;
  label: string | null;
  norma: NormaNode | null;
  text_rank: number;
  section_hit: boolean;
  all_terms: boolean;
  cosine: number;
}

const STOPWORDS = new Set(
  "a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sob sobre e ou que qual quais quem como quando onde ser é são foi ao aos à às se seu sua seus suas meu minha mais menos muito já não sim há tem têm ter pode podem deve devem funciona funcionam fazer feito feita feitas feitos utilizado utilizada utilizadas utilizados existe existem significa entre pelo pela pelos pelas até desde durante após contra mediante quanto quantos quantas".split(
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

/**
 * O stemmer português do Postgres não une singular e plural de vários substantivos
 * ("margem" -> marg, "margens" -> margens). Cada termo vira uma expressão OR com a outra forma.
 */
export function termVariants(term: string): string[] {
  const swaps: [RegExp, string[]][] = [
    [/(.+)ns$/, ["$1m"]],
    [/(.+)m$/, ["$1ns"]],
    [/(.+)(?:ões|ães|ãos)$/, ["$1ão"]],
    [/(.+)ão$/, ["$1ões", "$1ãos", "$1ães"]],
    [/(.+)ais$/, ["$1al"]],
    [/(.+)al$/, ["$1ais"]],
    [/(.+)[rz]es$/, ["$1" + "r", "$1z"]],
    [/(.+[rz])$/, ["$1es"]],
    [/(.+)s$/, ["$1"]],
  ];
  const out = new Set([term]);
  // Palavras que terminam em -us/-is (campus, vírus, lápis) não são plurais regulares.
  if (/(?:us|is)$/.test(term)) return [term];
  const hit = swaps.find(([re]) => re.test(term));
  if (hit) for (const r of hit[1]) out.add(term.replace(hit[0], r));
  else out.add(`${term}s`);
  return [...out];
}

export function termExpression(term: string): string {
  return termVariants(term).join(" | ");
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
export async function analyzeTerms(
  terms: string[],
  collection: "exemplos" | "minha",
  sessionHash: string | null,
  docId: string | null = null,
): Promise<{ terms: string[]; missing: string[] }> {
  if (terms.length === 0) return { terms, missing: [] };
  const { rows } = await getPool().query<{ term: string; df: number; n: number; nodes: number }>(
    `SELECT t.term,
            count(*) FILTER (WHERE c.tsv @@ to_tsquery('portuguese', t.expr))::int AS df,
            count(*)::int AS n,
            max(numnode(to_tsquery('portuguese', t.expr)))::int AS nodes
       FROM unnest($1::text[], $4::text[]) AS t(term, expr), chunks c
       JOIN documents d ON d.id = c.doc_id
      WHERE c.chunking = d.chunking AND c.collection = $2
        AND ($2 = 'exemplos' OR (c.session_hash = $3 AND d.expires_at > now()))
        AND ($5::text IS NULL OR c.doc_id = $5)
      GROUP BY t.term, t.expr`,
    [terms, collection, sessionHash, terms.map(termExpression), docId],
  );
  // Sem nenhum trecho na coleção (ex.: sessão sem documento) não há como dizer que um termo falta.
  const missing = rows.length > 0 ? terms.filter((t) => rows.some((r) => r.term === t && r.df === 0 && r.nodes > 0)) : [];
  const common = new Set(terms.length < 2 ? [] : rows.filter((r) => r.n > 0 && r.df / r.n > COMMON_TERM_RATIO).map((r) => r.term));
  const kept = terms.filter((t) => !common.has(t));
  return { terms: kept.length > 0 ? kept : terms, missing };
}

export interface SearchOptions {
  /** Restringe a busca a um documento dentro da coleção e sessão autorizadas. */
  docId?: string;
  perList?: number;
  top?: number;
  rrfK?: number;
  /** Coleção consultada (padrão: exemplos). */
  collection?: "exemplos" | "minha";
  /** Hash da sessão do visitante; obrigatório para a coleção privada. */
  sessionHash?: string | null;
  /** Usa só uma das listas (para avaliação); o padrão é a fusão RRF das duas. */
  mode?: "hybrid" | "vector" | "text";
  /** Força um chunking nos documentos que têm os dois (para avaliação); o padrão é o de cada documento. */
  chunking?: "pagina" | "artigo";
}

/** HNSW filtra depois de varrer o índice; com dois chunkings no banco, uma varredura mais larga evita perder vizinhos. */
async function queryVector(pool: Pool, sql: string, params: unknown[]): Promise<Row[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL hnsw.ef_search = 200");
    const { rows } = await client.query<Row>(sql, params);
    await client.query("COMMIT");
    return rows;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function hybridSearch(question: string, options: SearchOptions = {}): Promise<Candidate[]> {
  const { perList = 20, top = 5, rrfK = 60, collection = "exemplos", sessionHash = null, mode = "hybrid", chunking, docId = null } = options;
  if (collection === "minha" && !sessionHash) return [];
  const pool = getPool();
  const vector = toVectorLiteral(await embedOne(question));
  const { terms, missing } = await analyzeTerms(queryTerms(question), collection, sessionHash, docId);
  const tsQuery = terms.map(termExpression).join(" | ");
  const allTermsQuery = terms.map((t) => `(${termExpression(t)})`).join(" & ");
  // Números (anos, artigos) em títulos de seção não bastam como evidência lexical.
  const sectionQuery = terms.filter((t) => !/\d/.test(t)).map(termExpression).join(" | ");

  const [textRows, vectorRows] = await Promise.all([
    tsQuery && mode !== "vector"
      ? pool.query<Row>(FULL_TEXT_SQL, [tsQuery, vector, perList, collection, sessionHash, sectionQuery, allTermsQuery, chunking, docId]).then((r) => r.rows)
      : Promise.resolve<Row[]>([]),
    mode === "text"
      ? Promise.resolve<Row[]>([])
      : collection === "minha" || docId
        ? pool.query<Row>(VECTOR_EXACT_SQL, [vector, perList, collection, sessionHash, docId, chunking]).then((r) => r.rows)
        : chunking
          ? queryVector(pool, VECTOR_FORCED_SQL, [vector, perList, collection, chunking])
          : queryVector(pool, VECTOR_SQL, [vector, perList, collection]),
  ]);

  const byId = new Map<number, Row>();
  const sectionHits = new Set<number>();
  const allTerms = new Set<number>();
  const norm = (rows: Row[]) =>
    rows.map((r) => {
      const id = Number(r.id);
      byId.set(id, r);
      if (r.section_hit) sectionHits.add(id);
      if (r.all_terms) allTerms.add(id);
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
      sectionHit: sectionHits.has(f.id),
      allTerms: allTerms.has(f.id),
      missingTerms: missing,
      ...(docId !== null && { documentScoped: true }),
      ...(row.norma && row.artigo != null ? { norma: { artigo: row.artigo, label: row.label ?? `Art. ${row.artigo}`, node: row.norma } } : {}),
    };
  });
}
