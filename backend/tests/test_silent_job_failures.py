"""Regression tests for jobs that failed in production without anyone noticing."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from openai import RateLimitError

from app.core.groq_pacing import BackgroundPacer
from app.qa_agent.weekly_insights.article_analyzer import ArticleAnalyzer
from app.schemas.article import RSSSource
from app.services.rss_service import RSSService
from app.tasks import learning_stagnation

# --- proactive DMs ---------------------------------------------------------


@pytest.mark.asyncio
async def test_proactive_job_continues_past_a_failing_recipient():
    from app.tasks.proactive_recommendation import proactive_recommendation_job

    users = [
        {"id": "u1", "discord_id": "discord_abc", "last_proactive_dm_at": None},
        {"id": "u2", "discord_id": "123", "last_proactive_dm_at": None},
    ]
    table = MagicMock()
    for method in ("select", "eq", "in_", "update"):
        getattr(table, method).return_value = table
    table.execute.return_value.data = users
    supabase = MagicMock()
    supabase.client.table.return_value = table
    send = AsyncMock(side_effect=[ValueError("bad id"), True])

    with (
        patch("app.tasks.proactive_recommendation.SupabaseService", return_value=supabase),
        patch("app.bot.client.bot", MagicMock()),
        patch(
            "app.tasks.proactive_recommendation.DMNotificationService.send_personalized_digest",
            send,
        ),
    ):
        await proactive_recommendation_job(["a1"])

    assert [call.args[0] for call in send.await_args_list] == ["discord_abc", "123"]
    assert send.await_args.kwargs == {"watch_ids": {"a1"}}


@pytest.mark.asyncio
async def test_proactive_dm_skips_non_discord_id():
    from app.bot.cogs.proactive_dm import send_proactive_dm

    bot = MagicMock(fetch_user=AsyncMock())
    assert await send_proactive_dm(bot, "discord_abc", []) is False
    bot.fetch_user.assert_not_awaited()


# --- learning stagnation ---------------------------------------------------


def _goal(goal_id, user_id="u1", discord_id="123", **extra):
    return {
        "id": goal_id,
        "user_id": user_id,
        "title": goal_id,
        "created_at": (datetime.now(UTC) - timedelta(days=30)).isoformat(),
        "users": {"discord_id": discord_id, "dm_notifications_enabled": True},
        **extra,
    }


async def _run_stagnation(goals, delivered=True):
    tables: dict[str, MagicMock] = {}

    def table(name):
        if name not in tables:
            t = MagicMock()
            for method in ("select", "eq", "order", "limit", "update"):
                getattr(t, method).return_value = t
            t.execute.return_value = MagicMock(data=goals if name == "learning_goals" else [])
            tables[name] = t
        return tables[name]

    supabase = MagicMock()
    supabase.client.table.side_effect = table
    user = MagicMock(send=AsyncMock(side_effect=None if delivered else RuntimeError("blocked")))
    bot = MagicMock(fetch_user=AsyncMock(return_value=user))
    with (
        patch.object(learning_stagnation, "SupabaseService", return_value=supabase),
        patch.object(
            learning_stagnation, "delivery_settings", AsyncMock(return_value=("daily", 1))
        ),
        patch("app.bot.client.bot", bot),
    ):
        await learning_stagnation.learning_stagnation_check_job()
    return user.send, tables["learning_goals"]


@pytest.mark.asyncio
async def test_stagnation_sends_one_reminder_per_user_per_day():
    send, goals_table = await _run_stagnation([_goal("g1"), _goal("g2"), _goal("g3")])
    send.assert_awaited_once()
    goals_table.update.assert_called_once()
    assert "dm_notifications_enabled" in goals_table.select.call_args.args[0]


@pytest.mark.asyncio
async def test_stagnation_names_the_next_stage_and_ignores_finished_paths():
    from app.services.discovery_stage import StageFocus

    with patch.object(
        learning_stagnation,
        "current_stage",
        side_effect=[
            StageFocus("", [], {"finished"}),
            StageFocus("Async IO", ["asyncio"], {"basics"}),
        ],
    ):
        send, _ = await _run_stagnation([_goal("finished"), _goal("active")])
    send.assert_awaited_once()
    message = send.await_args.args[0]
    assert "active" in message and "Async IO" in message and "100%" not in message


@pytest.mark.asyncio
async def test_stagnation_weekly_limit_counts_all_goals_of_a_user():
    now = datetime.now(UTC).isoformat()
    sent = {"last_stagnation_reminder_at": now, "stagnation_reminder_count_this_week": 1}
    send, _ = await _run_stagnation([_goal("g1"), _goal("g2", **sent), _goal("g3", **sent)])
    send.assert_not_awaited()


@pytest.mark.asyncio
async def test_undelivered_stagnation_reminder_is_not_counted():
    _, goals_table = await _run_stagnation([_goal("g1")], delivered=False)
    goals_table.update.assert_not_called()


# --- scheduler -------------------------------------------------------------


def test_scheduler_tolerates_late_starts():
    from app.tasks import scheduler

    with patch.object(scheduler, "_scheduler", None), patch.object(
        scheduler, "_dynamic_scheduler", None
    ):
        scheduler.setup_scheduler()
        assert scheduler._scheduler._job_defaults["misfire_grace_time"] == 600


# --- educational articles --------------------------------------------------


@pytest.mark.asyncio
async def test_educational_articles_endpoint_returns_articles():
    from app.api.learning_content import get_educational_articles

    classifier = MagicMock(get_educational_articles=AsyncMock(return_value=[{"id": "a"}]))
    result = await get_educational_articles(["guide"], 0.6, 5, classifier)
    assert result == {"articles": [{"id": "a"}], "count": 1}


# --- weekly insights -------------------------------------------------------


@pytest.fixture
def analyzer():
    with patch(
        "app.qa_agent.weekly_insights.article_analyzer.background_pacer",
        BackgroundPacer(0, 0),
    ):
        instance = ArticleAnalyzer()
        instance.client = MagicMock()
        yield instance


def _rate_limit():
    response = httpx.Response(429, request=httpx.Request("POST", "https://groq"))
    return RateLimitError("rate limited", response=response, body=None)


@pytest.mark.asyncio
async def test_analyzer_stops_calling_llm_when_quota_is_exhausted(analyzer):
    create = analyzer.client.chat.completions.create = AsyncMock(side_effect=_rate_limit())
    results = await analyzer.analyze_articles([{"id": str(i), "title": "t"} for i in range(8)])
    assert create.await_count == 3
    assert len(results) == 8
    assert all(r["themes"] == [] for r in results)


@pytest.mark.asyncio
async def test_analyzer_reuses_analysis_between_users(analyzer):
    message = MagicMock()
    message.choices[0].message.content = '{"themes": ["ai"]}'
    create = analyzer.client.chat.completions.create = AsyncMock(return_value=message)
    first = await analyzer.analyze_articles([{"id": "1", "title": "t"}])
    second = await analyzer.analyze_articles([{"id": "1", "title": "t"}])
    assert first == second
    create.assert_awaited_once()


# --- RSS -------------------------------------------------------------------


def _response(status, text=""):
    return httpx.Response(status, text=text, request=httpx.Request("GET", "https://e.com/feed"))


@pytest.mark.asyncio
async def test_feed_falls_back_to_reader_user_agent_on_403():
    client = MagicMock(get=AsyncMock(side_effect=[_response(403), _response(200, "<rss/>")]))
    with patch("app.services.rss_service.classify_target", return_value=MagicMock(allowed=True)):
        content = await RSSService()._fetch_feed_content(client, "https://e.com/feed")
    assert content == "<rss/>"
    assert "RSS reader" in client.get.await_args.kwargs["headers"]["User-Agent"]


@pytest.mark.asyncio
async def test_permanent_feed_error_is_not_retried():
    client = MagicMock(get=AsyncMock(return_value=_response(410)))
    with (
        patch("app.services.rss_service.classify_target", return_value=MagicMock(allowed=True)),
        pytest.raises(httpx.HTTPStatusError),
    ):
        await RSSService()._fetch_feed_content(client, "https://e.com/feed")
    client.get.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("stored", [[], ["https://e.com/post?utm_source=rss"]])
async def test_same_article_under_two_urls_is_kept_once(stored):
    now = datetime.now(UTC).strftime("%a, %d %b %Y %H:%M:%S GMT")
    items = "".join(
        f"<item><title>T</title><link>{link}</link><pubDate>{now}</pubDate></item>"
        for link in ("https://e.com/post?utm_source=rss", "https://e.com/post#atom-everything")
    )
    source = RSSSource(name="E", url="https://e.com/feed", category="c")
    service = RSSService()
    service._fetch_feed_content = AsyncMock(
        return_value=f"<rss version='2.0'><channel>{items}</channel></rss>"
    )
    supabase = MagicMock(get_active_feeds=AsyncMock(return_value=[source]))
    table = supabase.client.table.return_value
    table.select.return_value.eq.return_value.execute.return_value.data = [
        {"id": str(uuid4()), "url": "https://e.com/feed"}
    ]
    table.select.return_value.in_.return_value.execute.return_value.data = [
        {"url": url} for url in stored
    ]
    with patch("app.services.web_scraper.scrape_article", AsyncMock(return_value=None)):
        articles, _ = await service.fetch_new_articles([source], supabase)
    assert [str(a.url) for a in articles] == ([] if stored else ["https://e.com/post"])
