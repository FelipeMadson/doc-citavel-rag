CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  id          text PRIMARY KEY,
  title       text NOT NULL,
  source_url  text NOT NULL,
  file_name   text NOT NULL,
  sha256      text NOT NULL,
  page_count  integer NOT NULL,
  ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pages (
  doc_id text    NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page   integer NOT NULL CHECK (page >= 1),
  text   text    NOT NULL,
  PRIMARY KEY (doc_id, page)
);

CREATE TABLE IF NOT EXISTS chunks (
  id        bigserial PRIMARY KEY,
  doc_id    text    NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page      integer NOT NULL,
  section   text,
  position  integer NOT NULL,
  content   text    NOT NULL,
  tsv       tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', content)) STORED,
  embedding vector(384) NOT NULL
);

CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_doc_page_idx ON chunks (doc_id, page);
