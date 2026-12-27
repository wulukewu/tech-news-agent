"""The digest sent by direct message: same picks as the Today page, readable on its own."""

from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch
from urllib.parse import urlsplit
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
    supabase.client.rpc.return_value.execute.return_value.data = [str(p.id) for p in picks.articles]
    with (
        patch.object(dm, "SupabaseService", return_value=supabase),
        patch.object(dm, "delivery_settings", AsyncMock(return_value=("daily", 1))),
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
    url = urlsplit(link.url)
    assert url.path == "/today"
    assert url.query == "&".join(f"digest={p.id}" for p in picks.articles)
    feedback = next(item for item in view.children if item.custom_id == "discovery_feedback")
    assert len(feedback.options) == 15
    assert feedback.options[0].value == f"more:{picks.articles[0].id}"
    claim = supabase.client.rpc.call_args.args[1]
    assert [item["id"] for item in claim["p_picks"]] == [str(p.id) for p in picks.articles]
    update = supabase.client.table.return_value.update
    assert update.call_args.args[0]["notification_type"] == "daily"
    update.return_value.eq.return_value.eq.assert_called_once_with(
        "notification_type", f"pending:{claim['p_claim']}"
    )


@pytest.mark.asyncio
async def test_nothing_new_sends_nothing():
    ok, user, _ = await send(TodayPicks(total=0, days=1, articles=[]))
    assert ok is None
    user.send.assert_not_awaited()


async def test_paused_digest_only_offers_skipping_and_is_routed_statelessly():
    item = pick()
    ok, user, _ = await send(TodayPicks(total=1, days=1, articles=[item], learning_enabled=False))
    assert ok
    view = user.send.await_args.kwargs["view"]
    assert view.is_finished()
    feedback = next(child for child in view.children if child.custom_id == "discovery_feedback")
    assert [option.value for option in feedback.options] == [f"skip:{item.id}"]


async def test_one_manual_dm_includes_only_winning_stories_and_retries_only_the_receipt():
    from app.bot.cogs.proactive_dm import send_proactive_dm

    user = MagicMock(send=AsyncMock())
    bot = MagicMock(fetch_user=AsyncMock(return_value=user))
    service = MagicMock()
    first, second, lost = pick(), pick(), pick()
    sibling = str(uuid4())
    first.related_ids = [sibling]
    service.client.rpc.return_value.execute.return_value.data = [str(first.id), str(second.id)]
    items = [
        {
            "user_id": "u",
            "pick": p,
            "article": {"id": str(p.id), "url": str(p.url)},
            "reason": "符合你的學習目標",
        }
        for p in [first, second, lost]
    ]
    table = service.client.table.return_value
    finish = table.update.return_value.eq.return_value.eq.return_value.execute
    finish.side_effect = [OSError("connection lost"), OSError("retry"), None]
    with patch("app.services.discovery_delivery.asyncio.sleep", AsyncMock()):
        assert await send_proactive_dm(bot, "123", items, service) is True
    assert finish.call_count == 3
    user.send.assert_awaited_once()
    kwargs = user.send.await_args.kwargs
    assert len(kwargs["embeds"]) == 2
    link = next(child.url for child in kwargs["view"].children if getattr(child, "url", None))
    assert link.endswith(f"?digest={first.id}&digest={second.id}")
    claim = service.client.rpc.call_args.args[1]["p_picks"][0]
    assert set(claim["related_ids"]) == {sibling, str(first.id)}
    service.client.rpc.return_value.execute.return_value.data = []
    assert await send_proactive_dm(bot, "123", items, service) is None
    user.send.assert_awaited_once()
    assert finish.call_count == 3


@pytest.mark.asyncio
async def test_blocked_messages_are_not_remembered_as_sent():
    error = discord.Forbidden(MagicMock(status=403, reason="no"), "blocked")
    ok, _, supabase = await send(TodayPicks(total=1, days=1, articles=[pick()]), error)
    assert not ok
    supabase.record_sent_articles.assert_not_awaited()
    supabase.client.table.return_value.delete.assert_called_once()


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
