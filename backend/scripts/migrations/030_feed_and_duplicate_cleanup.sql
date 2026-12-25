-- Migration 030: repair dead feeds and remove duplicate articles
--
-- Data only, no schema change. Idempotent. Paste into the Supabase SQL Editor.
-- Duplicates are rows whose URLs differ only by feed/tracking decorations
-- (see app/core/article_url.py). The oldest copy is kept; copies that a user
-- saved, rated or studied are never deleted.

BEGIN;

-- Feeds that moved
UPDATE feeds SET url = 'https://research.google/blog/rss/'
WHERE url = 'http://googleresearch.blogspot.com/atom.xml'
  AND NOT EXISTS (SELECT 1 FROM feeds WHERE url = 'https://research.google/blog/rss/');

UPDATE feeds SET url = 'https://lilianweng.github.io/index.xml'
WHERE url = 'https://lilianweng.github.io/lil-log/feed.xml'
  AND NOT EXISTS (SELECT 1 FROM feeds WHERE url = 'https://lilianweng.github.io/index.xml');

-- Feeds that are gone: ACM Queue returns 410, High Scalability stopped in 2024
UPDATE feeds SET is_active = false
WHERE url IN (
    'https://queue.acm.org/rss/feeds/queuecontent.xml',
    'http://feeds.feedburner.com/HighScalability'
);

CREATE TEMP TABLE article_canonical ON COMMIT DROP AS
SELECT id, url, canonical,
       first_value(id) OVER (PARTITION BY canonical ORDER BY created_at, id) AS keep_id
FROM (
    SELECT id, url, created_at,
           regexp_replace(
               regexp_replace(
                   regexp_replace(url, '#atom-everything$', ''),
                   '\?source=rss[^&#]*$', ''),
               '^https://netflixtechblog\.medium\.com/', 'https://netflixtechblog.com/'
           ) AS canonical
    FROM articles
) normalized;

-- Carry the "already sent" record over so nobody is sent the kept copy again
INSERT INTO dm_sent_articles (user_id, article_id, sent_at, notification_type)
SELECT s.user_id, c.keep_id, s.sent_at, s.notification_type
FROM dm_sent_articles s
JOIN article_canonical c ON c.id = s.article_id AND c.id <> c.keep_id
ON CONFLICT (user_id, article_id) DO NOTHING;

DELETE FROM articles a
USING article_canonical c
WHERE a.id = c.id
  AND c.id <> c.keep_id
  AND NOT EXISTS (SELECT 1 FROM reading_list r WHERE r.article_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM learning_progress p WHERE p.article_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM content_feedback f WHERE f.article_id = a.id);

UPDATE articles a SET url = c.canonical
FROM article_canonical c
WHERE a.id = c.id
  AND c.id = c.keep_id
  AND a.url <> c.canonical
  AND NOT EXISTS (SELECT 1 FROM articles o WHERE o.url = c.canonical);

COMMIT;
