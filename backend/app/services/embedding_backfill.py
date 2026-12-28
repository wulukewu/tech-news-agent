"""Give articles that were stored without an embedding another chance.

A failed embedding call does not stop an article from being stored, but vector
search cannot see the article afterwards. Only rows whose embedding is still
NULL are ever written.
"""

import asyncio
import logging
from typing import Any

from app.services.voyage_embedding import embed_texts

logger = logging.getLogger(__name__)

BATCH_SIZE = 10
# Voyage keys without billing allow 3 requests a minute. Two leaves one for
# readers, whose questions fall back to keyword search when it is refused.
PAUSE_SECONDS = 30.0


async def backfill_missing_embeddings(
    client: Any,
    limit: int = 30,
    batch_size: int = BATCH_SIZE,
    pause_seconds: float = PAUSE_SECONDS,
) -> tuple[int, int]:
    """Embed up to `limit` articles, newest first. Returns (updated, attempted)."""
    rows = (
        client.table("articles")
        .select("id, title, ai_summary")
        .is_("embedding", "null")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    ).data or []

    updated = 0
    for start in range(0, len(rows), batch_size):
        if start:
            await asyncio.sleep(pause_seconds)
        batch = rows[start : start + batch_size]
        # Same text as the fetch job, so old and new vectors are comparable.
        embeddings = await embed_texts([f"{r['title']} {r.get('ai_summary') or ''}" for r in batch])
        if len(embeddings) != len(batch):
            logger.error("Got %d embeddings for %d articles", len(embeddings), len(batch))
            continue
        for row, embedding in zip(batch, embeddings):
            if not embedding:
                continue
            result = (
                client.table("articles")
                .update({"embedding": embedding})
                .eq("id", row["id"])
                .is_("embedding", "null")
                .execute()
            )
            updated += len(result.data or [])
    return updated, len(rows)
