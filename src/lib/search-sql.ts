/**
 * SQL da busca híbrida. Duas listas ranqueadas independentes (texto e vetor) que o
 * código funde com Reciprocal Rank Fusion (src/lib/rrf.ts).
 *
 * Parâmetros da busca textual:
 *   $1 = tsquery em OR (ex.: 'dados | pessoais | encarregado')
 *   $2 = embedding da pergunta, literal pgvector ('[0.1,0.2,...]')
 *   $3 = quantos candidatos a lista devolve
 *   $4 = coleção ('exemplos' | 'minha'), $5 = hash da sessão (só vale para 'minha')
 *   $6 = tsquery só com termos alfabéticos (vazia se não houver), usada para marcar section_hit
 *   $7 = tsquery em AND com todos os termos da pergunta; all_terms marca o trecho cujo texto ou seção cobre todos
 *   $8 = chunking forçado ('pagina' | 'artigo'; só a avaliação usa), ou null para o que vale em cada documento
 *   $9 = id do documento selecionado, ou null para pesquisar a coleção.
 * Parâmetros da busca vetorial: $1 = embedding, $2 = limite, $3 = coleção.
 * VECTOR_EXACT_SQL: $4 = hash da sessão, $5 = id opcional, $6 = chunking opcional.
 * VECTOR_FORCED_SQL (só a avaliação): $1 = embedding, $2 = limite, $3 = coleção, $4 = chunking forçado.
 * Documentos privados vencidos nunca entram, mesmo antes da limpeza.
 *
 * Ambas devolvem a similaridade de cosseno (1 - distância), usada como pontuação de
 * relevância absoluta para decidir se a resposta está (ou não) nos documentos.
 */

/** Lista 1: full-text em português, ordenada por ts_rank_cd. */
export const FULL_TEXT_SQL = `
SELECT c.id,
       c.doc_id,
       d.title       AS doc_title,
       c.page,
       c.section,
       c.content,
       c.artigo, c.label, c.norma,
       ts_rank_cd(c.tsv, q.query)       AS text_rank,
       ($6 <> '' AND to_tsvector('portuguese', coalesce(c.section, '')) @@ to_tsquery('portuguese', $6)) AS section_hit,
       ($7 <> '' AND (c.tsv || to_tsvector('portuguese', coalesce(c.section, ''))) @@ to_tsquery('portuguese', $7)) AS all_terms,
       1 - (c.embedding <=> $2::vector) AS cosine
  FROM chunks c
  JOIN documents d ON d.id = c.doc_id,
       to_tsquery('portuguese', $1) AS q(query)
 WHERE c.tsv @@ q.query
   AND c.collection = $4
   AND c.chunking = coalesce($8, d.chunking)
   AND ($9::text IS NULL OR c.doc_id = $9)
   AND (c.collection = 'exemplos' OR (c.session_hash = $5 AND d.expires_at > now()))
 ORDER BY text_rank DESC, c.id
 LIMIT $3
`;

/**
 * Lista 2: vizinhos mais próximos por distância de cosseno (índice HNSW). Sem desempate
 * por id no ORDER BY, para o planner poder usar o índice; o desempate fica no RRF.
 */
export const VECTOR_SQL = `
SELECT n.id,
       n.doc_id,
       d.title       AS doc_title,
       n.page,
       n.section,
       n.content,
       n.artigo, n.label, n.norma,
       0::real       AS text_rank,
       false         AS section_hit,
       false         AS all_terms,
       1 - n.distance AS cosine
  FROM (
        SELECT c.id, c.doc_id, c.page, c.section, c.content, c.artigo, c.label, c.norma,
               c.embedding <=> $1::vector AS distance
          FROM chunks c
         WHERE c.collection = 'exemplos' AND c.is_active AND $3 = 'exemplos'
         ORDER BY c.embedding <=> $1::vector
         LIMIT $2
       ) n
  JOIN documents d ON d.id = n.doc_id
 ORDER BY n.distance
`;

/** Como VECTOR_SQL, mas com o chunking forçado ($4): a linha de base por página da avaliação. */
export const VECTOR_FORCED_SQL = VECTOR_SQL.replace("c.is_active AND $3 = 'exemplos'", "c.chunking = $4 AND $3 = 'exemplos'");

/**
 * Lista 2 para um documento selecionado ou para a coleção privada. A
 * busca é exata. O CTE materializado impede o planner de usar o HNSW, que perderia vizinhos
 * ao filtrar depois da varredura do índice.
 */
export const VECTOR_EXACT_SQL = `
WITH eligible AS MATERIALIZED (
  SELECT c.id, c.doc_id, c.page, c.section, c.content, c.artigo, c.label, c.norma, d.title AS doc_title,
         c.embedding <=> $1::vector AS distance
    FROM chunks c
    JOIN documents d ON d.id = c.doc_id
   WHERE c.collection = $3
     AND ($3 = 'exemplos' OR (c.session_hash = $4 AND d.expires_at > now()))
     AND ($5::text IS NULL OR c.doc_id = $5)
     AND c.chunking = coalesce($6, d.chunking)
)
SELECT id, doc_id, doc_title, page, section, content, artigo, label, norma,
       0::real AS text_rank,
       false AS section_hit,
       false AS all_terms,
       1 - distance AS cosine
  FROM eligible
 ORDER BY distance, id
 LIMIT $2
`;
