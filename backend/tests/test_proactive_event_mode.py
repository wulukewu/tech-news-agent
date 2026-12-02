"""Integration tests: event aggregation wired into the proactive DM path.

Covers:
1. _build_recommendations returns EVENT-level payloads when embeddings make
   duplicates merge; sources preserved; rep fronted by best member.
2. Flag off → legacy per-article payload shape returned instead.
3. Aggregate failure degrades gracefully to legacy scoring, never raises.
4. _event_reason wording includes corroboration for n_sources > 1.
"""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import pytest


def _vec(seed: float) -> list[float]:
    """Deterministic NEAR-ORTHOGONAL basis vector keyed by int(seed)."""
    import math as _m

    k = abs(int(seed))
    dim = 16
    v = [((k + j) % 7 - 3) / 100.0 for j in range(dim)]
    v[k % dim] += 1.0
    n = _m.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


def make_db(article_rows, pref_weights=None, rating_history=None):
    """Persistent per-table Supabase stand-in: every .table(name) call returns
    THE SAME fluent mock whose .execute() serves the stored data snapshot."""
    sb = MagicMock()
    state = {
        "articles": {"data": list(article_rows)},
        "reading_list": {"data": list(rating_history or [])},
        "preference_model": {
            "data": ([{"category_weights": pref_weights}] if pref_weights is not None else [])
        },
        "learning_goals": {"data": []},
    }
    mocks: dict[str, MagicMock] = {}

    def table(name):
        if name in mocks:
            return mocks[name]
        t = MagicMock()
        t.select.return_value = t
        t.eq.return_value = t
        t.in_.return_value = t
        t.order.return_value = t
        t.limit.return_value = t
        t.not_.return_value = t
        t.is_.return_value = t
        t.single.return_value = t
        t.update.return_value = t
        t.insert.return_value = t
        # postgrest negation: code uses .not_.is_("col","null")
        not_builder = MagicMock(name="not-builder")
        not_builder.is_.return_value = t
        not_builder.eq.return_value = t
        not_builder.return_value = t
        t.not_ = not_builder

        def _exec(*a, **kw):
            data = list(state.get(name, {}).get("data", []))
            if getattr(t.single.called, "__bool__", lambda: False)():
                if not data:
                    raise ValueError(f"No rows for {name} (single)")
                # postgrest .single() unwraps to a bare object
                return MagicMock(data=data[0])
            return MagicMock(data=data)

        t.execute.side_effect = _exec
        mocks[name] = t
        return t

    sb.client.table.side_effect = table
    return sb


NOW = datetime.now(UTC)

DUP_ROWS = [
    {
        "id": "dup-b",
        "title": "Acme launches open model",
        "url": "https://b.example/acme?utm_source=rss",
        "published_at": (NOW - timedelta(hours=2)).isoformat(),
        "tinkering_index": 4,
        "content_type": "news",
        "embedding": _vec(9),
        "ai_summary": "launch recap",
        "feed_name": "BlogB",
        "category": "AI",
    },
    {
        "id": "dup-a",
        "title": "Hands-on with Acme's new open model",
        "url": "https://a.example/hands-on/",
        "published_at": (NOW - timedelta(hours=7)).isoformat(),
        "tinkering_index": 5,
        "content_type": "tutorial",
        "embedding": _vec(9),
        "ai_summary": "walkthrough",
        "feed_name": "BlogA",
        "category": "AI",
    },
]

UNIQUE_ROW = {
    "id": "uni-1",
    "title": "Deep dive: linux namespaces",
    "url": "https://l.example/namespaces",
    "published_at": (NOW - timedelta(hours=1)).isoformat(),
    "tinkering_index": 3,
    "content_type": "guide",
    "embedding": _vec(1200),
    "ai_summary": "ns internals",
    "feed_name": "LinuxWeekly",
    "category": "OS",
}

HISTORY = [
    {"rating": 5, "articles": {"category": "AI"}},
    {"rating": 4, "articles": {"category": "OS"}},
    {"rating": 5, "articles": {"category": "AI"}},
    {"rating": 4, "articles": {"category": "DevOps"}},
    {"rating": 5, "articles": {"category": "AI"}},
]


class TestBuildRecommendationsEventMode:
    @pytest.mark.asyncio
    async def test_duplicates_become_one_event_with_sources(self):
        from app.tasks.proactive_recommendation import _build_recommendations

        rows = DUP_ROWS + [UNIQUE_ROW]
        sb = make_db(rows, pref_weights={"AI": 0.9}, rating_history=HISTORY)

        result = await _build_recommendations(
            sb, adjuster=None, user_id="u", discord_id="d", new_articles=rows
        )

        merged = [r for r in result if r["article"].get("n_sources") == 2]
        assert len(merged) == 1, f"got sources={[r['article'].get('n_sources') for r in result]}"
        ev_article = merged[0]["article"]
        assert {s["feed_name"] for s in ev_article["sources"]} == {"BlogA", "BlogB"}
        assert ev_article["tinkering_index"] == 5  # better member fronts it
        assert ev_article["event_score"] >= 0
        assert "共 2 個來源報導" in merged[0]["reason"]

    @pytest.mark.asyncio
    async def test_flag_off_returns_legacy_shape(self):
        from app.tasks import proactive_recommendation as pr

        rows = list(DUP_ROWS)
        sb = make_db(rows, pref_weights={}, rating_history=HISTORY)
        adjuster = MagicMock()
        scored = [
            {**r, "preference_score": 0.5}
            for r in sorted(rows, key=lambda x: -(x.get("tinkering_index") or 0))
        ]
        adjuster.score_articles = AsyncMock(return_value=scored)

        with (
            patch.object(pr, "_get_learning_path_articles", new=AsyncMock(return_value=[])),
            patch.dict("os.environ", {"EVENT_AGGREGATION_ENABLED": "0"}),
        ):
            result = await pr._build_recommendations(sb, adjuster, "u", "d", rows)

        # legacy path emits one entry per top article without n_sources keys
        assert result and all("n_sources" not in r["article"] for r in result)
        adjuster.score_articles.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_aggregation_crash_falls_back_to_legacy_ranking(self):
        from app.tasks import proactive_recommendation as pr

        rows = list(DUP_ROWS)
        sb = make_db(rows, pref_weights={}, rating_history=HISTORY)
        adjuster = MagicMock()
        adjuster.score_articles = AsyncMock(return_value=[{**rows[0], "preference_score": 0.9}])

        with (
            patch.object(pr, "_get_learning_path_articles", new=AsyncMock(return_value=[])),
            patch(
                "app.services.event_aggregation.aggregate_and_rank",
                side_effect=RuntimeError("boom"),
            ),
        ):
            result = await pr._build_recommendations(sb, adjuster, "u", "d", rows)

        assert len(result) >= 1  # legacy fallback produced output
        adjuster.score_articles.assert_awaited()


class TestDeliveryLedger:
    def test_collect_ids_dedupes_rep_and_sources(self):
        from app.tasks.proactive_recommendation import _collect_delivered_article_ids

        items = [
            {
                "article": {
                    "id": "rep-1",
                    "n_sources": 2,
                    "sources": [
                        {"article_id": "rep-1"},
                        {"article_id": "src-b"},
                    ],
                }
            },
            {"article": {"id": "rep-2", "sources": []}},
            {"article": {}},
        ]
        ids = _collect_delivered_article_ids(items)
        assert ids == ["rep-1", "src-b", "rep-2"]

    @pytest.mark.asyncio
    async def test_record_writes_upsert_rows_with_conflict_target(self):
        from app.tasks.proactive_recommendation import _record_event_deliveries

        sb = MagicMock()
        tbl = MagicMock()
        tbl.upsert.return_value = tbl  # fluent chain returns same builder
        sb.client.table.return_value = tbl
        await _record_event_deliveries(sb, "u-1", ["a", "b"])

        sb.client.table.assert_called_once_with("dm_sent_articles")
        rows = tbl.upsert.call_args.args[0]
        assert len(rows) == 2 and {r["article_id"] for r in rows} == {"a", "b"}
        assert all(r["notification_type"] == "proactive_dm" for r in rows)
        assert tbl.upsert.call_args.kwargs.get("on_conflict") == "user_id,article_id"
        tbl.execute.assert_called_once()

    @pytest.mark.asyncio
    async def test_record_failure_is_swallowed(self):
        from app.tasks.proactive_recommendation import _record_event_deliveries

        sb = MagicMock()
        tbl = MagicMock()
        tbl.upsert.return_value = tbl
        tbl.execute.side_effect = RuntimeError("ledger down")
        sb.client.table.return_value = tbl
        # must not raise
        await _record_event_deliveries(sb, "u", ["x"])


class TestEventReason:
    def test_multi_source_reason_mentions_feeds_and_count(self):
        from app.tasks.proactive_recommendation import _event_reason

        ev = {
            "n_sources": 3,
            "sources": [
                {"feed_name": "Alpha"},
                {"feed_name": "Beta"},
                {"feed_name": "Gamma"},
            ],
            "score_breakdown": {"preference": 0.7},
        }
        text = _event_reason(ev)
        assert "3 個來源" in text and "Alpha" in text and "偏好主題" in text

    def test_single_source_reason_has_no_corroboration_claim(self):
        from app.tasks.proactive_recommendation import _event_reason

        text = _event_reason(
            {"n_sources": 1, "sources": [{"feed_name": "X"}], "score_breakdown": {}}
        )
        assert "來源報導" not in text
