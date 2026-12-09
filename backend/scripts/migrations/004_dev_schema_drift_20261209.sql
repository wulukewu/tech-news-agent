-- =====================================================================
-- Migration 004: align dev project (ieqsk...) schema with SSOT
--
-- Discovered 2026-12-09 by the final-project benchmark qa-real run:
-- the dev Supabase project never received migrations that landed in
-- scripts/init_complete.sql, so code paths selecting these columns fail
-- at runtime (e.g. the QA keyword fallback errors with 42703 whenever
-- Voyage embedding is unavailable).
--
-- Prod-side parity was verified via introspection against
-- tech-news-agent-us (ymoa...): all columns below already exist there.
--
-- Idempotent: safe to re-run. Paste whole file into Supabase SQL Editor.
-- Per AGENTS.md, init_complete.sql stays the SSOT; this file only brings
-- an drifted existing database up to it.
-- =====================================================================

-- ---- articles ----
ALTER TABLE articles ADD COLUMN IF NOT EXISTS actionable_takeaway TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'articles' AND column_name = 'fts_vector'
    ) THEN
        ALTER TABLE articles
            ADD COLUMN fts_vector tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                setweight(to_tsvector('english', coalesce(ai_summary, '')), 'B')
            ) STORED;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_articles_fts ON articles USING gin(fts_vector);

-- ---- conversations (Discord Thread + Summary Buffer Memory, migration 027) ----
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS thread_id TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS summary_buffer TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS summary_updated_at TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS summarized_until_message_at TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS approx_token_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_conversations_thread_id ON conversations(thread_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_discord_thread_unique
    ON conversations(thread_id)
    WHERE platform = 'discord' AND thread_id IS NOT NULL;

-- ---- conversation_messages ----
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS thread_id TEXT;
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS approx_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS is_summarized BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_conversation_messages_thread_created
    ON conversation_messages(thread_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversation_messages_thread_unsummarized
    ON conversation_messages(thread_id, is_summarized, created_at);

-- ---- user_notification_preferences ----
ALTER TABLE user_notification_preferences ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}';

-- ---- verification queries (run after; expect zero missing) ----
-- SELECT table_name, column_name FROM information_schema.columns
-- WHERE table_name IN ('articles','conversations','conversation_messages','user_notification_preferences')
--   AND column_name IN ('actionable_takeaway','fts_vector','thread_id','summary_buffer',
--     'summary_updated_at','summarized_until_message_at','approx_token_count',
--     'approx_tokens','is_summarized','metadata');
