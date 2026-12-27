"""Query building for GET /api/articles/me and the feed health rule."""

from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest

from app.api.articles import get_my_articles, search_filter
from app.api.feeds import _feed_health


def _chain(data, count=0):
    query = MagicMock()
    for name in ("select", "eq", "in_", "or_", "gte", "order", "range", "is_", "neq"):
        getattr(query, name).return_value = query
    query.not_ = query
    query.execute.return_value = MagicMock(data=data, count=count)
    return query


@pytest.mark.asyncio
async def test_articles_filters_are_applied_server_side():
    articles = _chain([], count=0)
    tables = {
        "user_subscriptions": _chain([{"feed_id": "f1"}]),
        "articles": articles,
        "reading_list": _chain([]),
    }
    with patch("app.api.articles.SupabaseService") as service:
        service.return_value.client.table.side_effect = tables.__getitem__
        await get_my_articles(
            page=2,
            page_size=20,
            category=["Self-Hosted, FOSS & Privacy"],
            search='say "hi"',
            min_tinkering=4,
            sort="latest",
            current_user={"user_id": "u1"},
        )

    # A category containing a comma stays one category
    articles.in_.assert_any_call("feeds.category", ["Self-Hosted, FOSS & Privacy"])
    articles.gte.assert_any_call("tinkering_index", 4)
    # Latin words match from their start: "say" but not "essay"
    articles.or_.assert_any_call(search_filter('say "hi"'))
    assert search_filter("rust") == r'title.imatch."\\mrust",ai_summary.imatch."\\mrust"'
    assert search_filter("系統") == 'title.ilike."%系統%",ai_summary.ilike."%系統%"'
    assert "漏洞" in search_filter("資安")
    # Depth only counts for articles that were read
    articles.neq.assert_any_call("reading_guide->>basis", "summary")
    articles.range.assert_called_once_with(20, 39)
    # No publication time window: older articles stay reachable
    assert not any(call.args[0] == "published_at" for call in articles.gte.call_args_list)


def test_feed_health_is_relative_to_the_latest_fetch_run():
    latest = datetime(2026, 7, 20, tzinfo=timezone.utc)
    assert _feed_health(None, latest) == "unknown"
    assert _feed_health(latest - timedelta(hours=6), latest) == "healthy"
    assert _feed_health(latest - timedelta(days=10), latest) == "error"
