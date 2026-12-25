-- Migration 031: keep what the AI needs to read an article for the user
--
-- Adds two columns; existing rows are not changed. Idempotent.
--   content        plain text of the article, for answering questions about it
--   reading_guide  what the AI made of it (see app/services/article_reader.py)

ALTER TABLE articles ADD COLUMN IF NOT EXISTS content TEXT;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS reading_guide JSONB;

-- Make the new columns visible to the API right away
NOTIFY pgrst, 'reload schema';
