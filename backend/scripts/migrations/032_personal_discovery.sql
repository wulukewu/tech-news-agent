-- Apply before deploying the discovery API or workers. Safe to re-run.
BEGIN;

-- Older installations created the ledger with migration 003, before notification_type.
ALTER TABLE dm_sent_articles ADD COLUMN IF NOT EXISTS notification_type TEXT NOT NULL DEFAULT 'legacy';
ALTER TABLE dm_sent_articles ALTER COLUMN notification_type DROP DEFAULT;
ALTER TABLE dm_sent_articles ADD COLUMN IF NOT EXISTS related_ids UUID[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS discovery_memories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('topic', 'interest', 'background', 'focus', 'watch', 'open_source', 'avoid')),
    term TEXT NOT NULL CHECK (char_length(trim(term)) BETWEEN 1 AND 80),
    origin TEXT NOT NULL CHECK (origin IN ('web', 'chat', 'import')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    UNIQUE (user_id, key)
);

CREATE TABLE IF NOT EXISTS discovery_feedback (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    article_id UUID NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL CHECK (reaction IN ('more', 'less', 'skip')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, article_id)
);

CREATE INDEX IF NOT EXISTS idx_discovery_feedback_recent ON discovery_feedback(user_id, updated_at DESC);

ALTER TABLE discovery_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovery_feedback ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_full_access" ON discovery_memories;
CREATE POLICY "service_role_full_access" ON discovery_memories FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "service_role_full_access" ON discovery_feedback;
CREATE POLICY "service_role_full_access" ON discovery_feedback FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Serialize only the claim, never hold a database lock while calling Discord.
CREATE OR REPLACE FUNCTION claim_discovery_articles(p_user UUID, p_claim UUID, p_picks JSONB)
RETURNS SETOF UUID LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
    pick JSONB;
    chosen UUID;
    siblings UUID[];
    is_watch BOOLEAN := COALESCE((p_picks->0->>'watch')::BOOLEAN, false);
    cooldown INTEGER;
BEGIN
    SELECT COALESCE(NULLIF(proactive_dm_frequency_hours, 0), 20)
    INTO cooldown FROM users WHERE id = p_user FOR UPDATE;
    DELETE FROM dm_sent_articles
    WHERE user_id = p_user AND notification_type LIKE 'pending:%'
      AND sent_at < now() - interval '15 minutes';
    -- A fetch and the hourly catch-up can discover different watches at once.
    IF is_watch AND EXISTS (
        SELECT 1 FROM dm_sent_articles WHERE user_id = p_user AND (
            notification_type LIKE 'pending:watch:%'
            OR (notification_type = 'watch' AND sent_at > now() - make_interval(hours => cooldown))
        )
    ) THEN RETURN; END IF;
    FOR pick IN SELECT value FROM jsonb_array_elements(p_picks) LOOP
        chosen := (pick->>'id')::UUID;
        siblings := ARRAY(SELECT value::UUID FROM jsonb_array_elements_text(pick->'related_ids'));
        -- Keep cluster membership on the receipt, not as extra deliveries.
        -- The other worker may see only a subset (a different window or a muted feed).
        IF NOT EXISTS (
            SELECT 1 FROM dm_sent_articles WHERE user_id = p_user
            AND (article_id = ANY(siblings) OR related_ids && siblings)
        ) THEN
            INSERT INTO dm_sent_articles (user_id, article_id, related_ids, notification_type)
            VALUES (p_user, chosen, siblings, (CASE WHEN is_watch THEN 'pending:watch:' ELSE 'pending:' END) || p_claim)
            ON CONFLICT (user_id, article_id) DO NOTHING;
            IF FOUND THEN RETURN NEXT chosen; END IF;
        END IF;
    END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION claim_discovery_articles(UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_discovery_articles(UUID, UUID, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
