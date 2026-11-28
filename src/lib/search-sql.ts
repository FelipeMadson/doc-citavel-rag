/**
 * SQL da busca híbrida. Duas listas ranqueadas independentes (texto e vetor) que o
 * código funde com Reciprocal Rank Fusion (src/lib/rrf.ts).
 *
 * Parâmetros da busca textual:
 *   $1 = tsquery em OR (ex.: 'dados | pessoais | encarregado')
 *   $2 = embedding da pergunta, literal pgvector ('[0.1,0.2,...]')
 *   $3 = quantos candidatos a lista devolve
 * Parâmetros da busca vetorial: $1 = embedding, $2 = limite.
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
       ts_rank_cd(c.tsv, q.query)       AS text_rank,
       1 - (c.embedding <=> $2::vector) AS cosine
  FROM chunks c
  JOIN documents d ON d.id = c.doc_id,
       to_tsquery('portuguese', $1) AS q(query)
 WHERE c.tsv @@ q.query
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
       0::real       AS text_rank,
       1 - n.distance AS cosine
  FROM (
        SELECT c.id, c.doc_id, c.page, c.section, c.content,
               c.embedding <=> $1::vector AS distance
          FROM chunks c
         ORDER BY c.embedding <=> $1::vector
         LIMIT $2
       ) n
  JOIN documents d ON d.id = n.doc_id
 ORDER BY n.distance
`;
