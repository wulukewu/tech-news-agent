"""The digest sent by direct message: same picks as the Today page, readable on its own."""

from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import discord
import pytest

from app.services import dm_notification_service as dm
from app.services.stack_service import StackAlert, StackItem
from app.services.today_picks import PickReason, TodayPick, TodayPicks


def pick(**extra):
    return TodayPick(
        **{
            "id": uuid4(),
            "feed_id": uuid4(),
            "title": "Rust [1.99] is out",
            "url": "https://example.com/a",
            "tinkering_index": 3,
            "ai_summary": "S" * 300,
            "feed_name": "F",
            "category": "Lang",
            **extra,
        }
    )


def test_embed_says_what_each_article_is_about():
    picks = TodayPicks(
        total=40,
        days=7,
        articles=[
            pick(
                reading_guide={"verdict": "編譯更快", "quotes": ["Q"]},
                reason=PickReason(kind="goal", value="Rust"),
            ),
            pick(actionable_takeaway="升級"),
            pick(),
        ],
    )
    embed = dm.digest_embed(picks, "weekly")
    assert embed.title == "本週重點"
    first, second, third = embed.description.split("\n\n")
    assert first.split("\n") == [
        "**1. [Rust (1.99) is out](https://example.com/a)**",
        "編譯更快",
        "-# 和你的學習目標「Rust」有關",
    ]
    assert second.endswith("升級")
    assert len(third.split("\n")[1]) == 120
    assert "40" in embed.footer.text


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (None, ("weekly", 1)),
        (("daily", False, "expert"), ("daily", 1)),
        (("weekly", True, "advanced"), ("weekly", 4)),
    ],
)
def test_settings(row, expected):
    keys = ("frequency", "tech_depth_enabled", "tech_depth_threshold")
    client = MagicMock()
    query = client.table.return_value.select.return_value.eq.return_value
    query.execute.return_value.data = [dict(zip(keys, row, strict=True))] if row else []
    assert dm._digest_settings(client, "u1") == expected


async def send(picks, send_error=None, stack=()):
    user = MagicMock(send=AsyncMock(side_effect=send_error))
    service = dm.DMNotificationService(MagicMock(fetch_user=AsyncMock(return_value=user)))
    supabase = MagicMock(
        get_or_create_user=AsyncMock(return_value=uuid4()), record_sent_articles=AsyncMock()
    )
    with (
        patch.object(dm, "SupabaseService", return_value=supabase),
        patch.object(dm, "_digest_settings", return_value=("daily", 1)),
        patch.object(dm, "get_today_picks", return_value=picks) as choose,
        patch.object(dm, "get_stack", AsyncMock(return_value=list(stack))),
        patch.object(dm.DMNotificationService, "_record", AsyncMock()),
    ):
        ok = await service.send_personalized_digest("123")
    assert choose.call_args.kwargs["for_digest"] is True
    return ok, user, supabase


@pytest.mark.asyncio
async def test_all_picks_are_sent_and_remembered():
    picks = TodayPicks(total=9, days=1, articles=[pick() for _ in range(5)])
    ok, user, supabase = await send(picks)
    assert ok
    view = user.send.await_args.kwargs["view"]
    [link] = [item for item in view.children if getattr(item, "url", None)]
    assert link.url.endswith("/app/today")
    assert supabase.record_sent_articles.await_args.args[1] == [str(p.id) for p in picks.articles]


@pytest.mark.asyncio
async def test_nothing_new_sends_nothing():
    ok, user, _ = await send(TodayPicks(total=0, days=1, articles=[]))
    assert ok
    user.send.assert_not_awaited()


@pytest.mark.asyncio
async def test_blocked_messages_are_not_remembered_as_sent():
    error = discord.Forbidden(MagicMock(status=403, reason="no"), "blocked")
    ok, _, supabase = await send(TodayPicks(total=1, days=1, articles=[pick()]), error)
    assert not ok
    supabase.record_sent_articles.assert_not_awaited()


@pytest.mark.asyncio
async def test_what_affects_the_user_is_sent_even_without_new_articles():
    alert = StackAlert(kind="exploited", label="CVE-1", date=datetime.now(UTC).date())
    patch_release = StackAlert(kind="release", label="1.2.3", date=datetime.now(UTC).date())
    stack = [StackItem(name="nginx 1.29", alerts=[alert, patch_release])]
    ok, user, _ = await send(TodayPicks(total=0, days=1, articles=[]), stack=stack)
    assert ok
    text = user.send.await_args.kwargs["embed"].description
    assert "**nginx** [漏洞" in text or "**nginx** 漏洞 CVE-1" in text
    assert "1.2.3" not in text
