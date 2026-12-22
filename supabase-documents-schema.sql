-- ============================================================
-- Devil's Desktop — Document RAG Schema (pgvector)
-- Run this in Supabase SQL Editor after enabling pgvector extension
-- ============================================================

-- Enable pgvector extension (required for vector similarity search)
CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================
-- Documents table
-- ============================================================
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) DEFAULT auth.uid(),
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'ready', 'error')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "documents_select_own" ON documents;
CREATE POLICY "documents_select_own" ON documents
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_insert_own" ON documents;
CREATE POLICY "documents_insert_own" ON documents
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_update_own" ON documents;
CREATE POLICY "documents_update_own" ON documents
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "documents_delete_own" ON documents;
CREATE POLICY "documents_delete_own" ON documents
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS documents_user_created_idx
  ON documents (user_id, created_at DESC);

-- ============================================================
-- Document chunks table with vector embeddings
-- ============================================================
CREATE TABLE IF NOT EXISTS document_chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) DEFAULT auth.uid(),
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  embedding VECTOR(1536), -- Dimension depends on embedding model (1536 for text-embedding-3-small, 768 for nomic-embed-text)
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chunks_select_own" ON document_chunks;
CREATE POLICY "chunks_select_own" ON document_chunks
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "chunks_insert_own" ON document_chunks;
CREATE POLICY "chunks_insert_own" ON document_chunks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "chunks_delete_own" ON document_chunks;
CREATE POLICY "chunks_delete_own" ON document_chunks
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS document_chunks_document_idx
  ON document_chunks (document_id, chunk_index);

CREATE INDEX IF NOT EXISTS document_chunks_user_idx
  ON document_chunks (user_id);

-- Vector similarity search index (HNSW)
-- Note: Adjust dimensions based on your embedding model:
-- - 1536 for OpenAI text-embedding-3-small
-- - 768 for nomic-embed-text (Ollama)
-- - 1024 for some other models
CREATE INDEX IF NOT EXISTS document_chunks_embedding_idx
  ON document_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- ============================================================
-- Vector similarity search function
-- ============================================================
CREATE OR REPLACE FUNCTION search_document_chunks(
  query_embedding VECTOR,
  match_threshold FLOAT DEFAULT 0.7,
  match_count INT DEFAULT 5,
  user_id_param UUID
)
RETURNS TABLE (
  id BIGINT,
  document_id UUID,
  user_id UUID,
  chunk_index INT,
  content TEXT,
  embedding VECTOR,
  metadata JSONB,
  created_at TIMESTAMPTZ,
  similarity FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    dc.id,
    dc.document_id,
    dc.user_id,
    dc.chunk_index,
    dc.content,
    dc.embedding,
    dc.metadata,
    dc.created_at,
    1 - (dc.embedding <=> query_embedding) AS similarity
  FROM document_chunks dc
  WHERE dc.user_id = user_id_param
    AND dc.embedding IS NOT NULL
    AND 1 - (dc.embedding <=> query_embedding) > match_threshold
  ORDER BY dc.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- ============================================================
-- Helper: Update document updated_at on chunk changes
-- ============================================================
CREATE OR REPLACE FUNCTION touch_document_on_chunk_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE documents
     SET updated_at = NOW()
   WHERE id = NEW.document_id
     AND user_id = (SELECT auth.uid());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS chunks_touch_document ON document_chunks;
CREATE TRIGGER chunks_touch_document
  AFTER INSERT OR UPDATE ON document_chunks
  FOR EACH ROW EXECUTE FUNCTION touch_document_on_chunk_change();

-- ============================================================
-- Optional: Auto-update document status when all chunks are embedded
-- ============================================================
CREATE OR REPLACE FUNCTION check_document_ready()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  unembedded_count INT;
BEGIN
  SELECT COUNT(*) INTO unembedded_count
  FROM document_chunks
  WHERE document_id = NEW.document_id
    AND embedding IS NULL;
  
  IF unembedded_count = 0 THEN
    UPDATE documents
       SET status = 'ready', updated_at = NOW()
     WHERE id = NEW.document_id
       AND status = 'processing';
  END IF;
  
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS check_document_ready_trigger ON document_chunks;
CREATE TRIGGER check_document_ready_trigger
  AFTER INSERT OR UPDATE ON document_chunks
  FOR EACH ROW EXECUTE FUNCTION check_document_ready();

-- ============================================================
-- Notes:
-- 1. Adjust VECTOR dimension (1536) to match your embedding model
-- 2. Enable pgvector extension in Supabase before running this
-- 3. The HNSW index parameters (m=16, ef_construction=64) can be tuned for your dataset size
-- 4. For production, consider adding a scheduled job to clean up orphaned chunks
-- ============================================================