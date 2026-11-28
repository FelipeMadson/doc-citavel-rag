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

-- Coleções: 'exemplos' (pública, somente leitura) e 'minha' (privada por sessão, expira).
-- Idempotente: os trechos já indexados passam a pertencer a 'exemplos'.
ALTER TABLE documents ALTER COLUMN source_url DROP NOT NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS collection   text NOT NULL DEFAULT 'exemplos';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS session_hash text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS expires_at   timestamptz;
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS collection   text NOT NULL DEFAULT 'exemplos';
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS session_hash text;

DO $$ BEGIN
  ALTER TABLE documents ADD CONSTRAINT documents_collection_check CHECK (
    (collection = 'exemplos' AND session_hash IS NULL AND expires_at IS NULL)
    OR (collection = 'minha' AND session_hash IS NOT NULL AND expires_at IS NOT NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS documents_session_idx ON documents (session_hash) WHERE session_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS documents_expires_idx ON documents (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS chunks_scope_idx ON chunks (collection, session_hash);

-- Chunking por artigo: normas (Art., §, inciso) viram um trecho por artigo, com o rótulo e a árvore para conferir a citação.
-- 'pagina' é o fallback para textos sem estrutura normativa. documents.chunking diz qual vale na busca.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS chunking text NOT NULL DEFAULT 'pagina';
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS chunking text NOT NULL DEFAULT 'pagina';
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS artigo   integer;
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS label    text;
ALTER TABLE chunks    ADD COLUMN IF NOT EXISTS norma    jsonb;
CREATE INDEX IF NOT EXISTS chunks_doc_artigo_idx ON chunks (doc_id, artigo) WHERE artigo IS NOT NULL;

-- is_active: o trecho pertence ao chunking que vale no documento (chunks.chunking = documents.chunking).
-- Evita a subconsulta correlacionada na busca vetorial e permite um HNSW parcial só com os trechos ativos dos exemplos.
ALTER TABLE chunks ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
UPDATE chunks c SET is_active = (c.chunking = d.chunking)
  FROM documents d WHERE d.id = c.doc_id AND c.is_active <> (c.chunking = d.chunking);
CREATE INDEX IF NOT EXISTS chunks_embedding_active_idx ON chunks USING hnsw (embedding vector_cosine_ops)
  WHERE is_active AND collection = 'exemplos';

-- Restrições de domínio (idempotentes).
DO $$ BEGIN ALTER TABLE chunks ADD CONSTRAINT chunks_page_check CHECK (page >= 1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE chunks ADD CONSTRAINT chunks_position_check CHECK (position >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE chunks ADD CONSTRAINT chunks_chunking_check CHECK (chunking IN ('pagina', 'artigo'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE documents ADD CONSTRAINT documents_chunking_check CHECK (chunking IN ('pagina', 'artigo'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE documents ADD CONSTRAINT documents_page_count_check CHECK (page_count >= 1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
