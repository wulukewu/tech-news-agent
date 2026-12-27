"""Short-lived, per-story Discord reservations shared by discovery senders."""

import asyncio
import logging
from collections.abc import AsyncIterator, Collection, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

logger = logging.getLogger(__name__)


@asynccontextmanager
async def reserve(
    client: Any, user_id: str, kind: str, stories: Mapping[str, Collection[str]]
) -> AsyncIterator[set[str]]:
    """Yield the representatives this sender won. A failed send releases only its own rows.

    Discord must be called inside the block and failures must propagate out of it.
    A crashed worker's reservations expire in claim_discovery_articles.
    """
    if not stories:
        yield set()
        return
    claim = str(uuid4())
    reservation = f"pending:watch:{claim}" if kind == "watch" else f"pending:{claim}"
    payload = [
        {"id": aid, "related_ids": sorted({aid, *related}), "watch": kind == "watch"}
        for aid, related in stories.items()
    ]

    def acquire() -> set[str]:
        return set(
            client.rpc(
                "claim_discovery_articles",
                {"p_user": user_id, "p_claim": claim, "p_picks": payload},
            )
            .execute()
            .data
        )

    def finish(sent: bool) -> None:
        table = client.table("dm_sent_articles")
        query = (
            table.update({"notification_type": kind, "sent_at": datetime.now(UTC).isoformat()})
            if sent
            else table.delete()
        )
        query.eq("user_id", user_id).eq("notification_type", reservation).execute()

    won = await asyncio.to_thread(acquire)
    sent = False
    try:
        yield won
        sent = True
    finally:
        # Both operations compare the unique claim, so retrying an ambiguous
        # database response cannot release another worker's lock or resend a DM.
        for attempt in range(3 if won else 0):
            try:
                await asyncio.to_thread(finish, sent)
                break
            except Exception:
                if attempt == 2:
                    logger.exception(
                        "Could not finalize discovery delivery %s (sent=%s)", claim, sent
                    )
                else:
                    await asyncio.sleep(0.25 * 4**attempt)
