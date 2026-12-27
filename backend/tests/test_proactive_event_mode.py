"""Integration tests: event aggregation wired into the proactive DM path.

Covers:
1. _build_recommendations returns EVENT-level payloads when embeddings make
   duplicates merge; sources preserved; rep fronted by best member.
2. Flag off → legacy per-article payload shape returned instead.
3. Aggregate failure degrades gracefully to legacy scoring, never raises.
4. _event_reason wording includes corroboration for n_sources > 1.
5. Send-time dedupe against dm_sent_articles (event granularity, lookback
   window, fail-open on ledger read errors, skip volume bookkeeping).
6. Legacy fallback quality gate (MIN_EVENT_SCORE applied on the legacy
   scoring scale; blocked-score distribution logged when everything is vetoed).
7. Delivery-lane tagging: learning-path fills are accounted separately from
   scored events and never claim to have passed the score gate.
8. min_score producing an empty payload → no DM is sent at job level.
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
        t.gte.return_value = t
        t.order.return_value = t
        t.limit.return_value = t
        t.not_.return_value = t
        t.is_.return_value = t
        t.single.return_value = t
        t.update.return_value = t
        t.insert.return_value = t
        t.upsert.return_value = t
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


# --------------------------------------------------------------------------- #
# Send-time dedupe against dm_sent_articles


class TestSendTimeDedupe:
    """Event-granularity dedupe before pushing: an event whose representative
    OR any source id was delivered within the lookback window is skipped."""

    def _ledger_rows(self, entries):
        return [{"article_id": aid, "sent_at": ts.isoformat()} for aid, ts in entries]

    @pytest.mark.asyncio
    async def test_second_cycle_source_does_not_rep_push_whole_event(self):
        # Cycle 1 pushed article dup-a; cycle 2 brings dup-b which clusters
        # into the SAME event -> the whole event must be skipped, not re-sent.
        from app.tasks.proactive_recommendation import _build_recommendations

        rows = list(DUP_ROWS)
        sb = make_db(
            rows,
            pref_weights={"AI": 0.9},
            rating_history=HISTORY,
        )
        # seed the ledger as if cycle 1 recorded its deliveries
        mocks = {}
        orig_side_effect = sb.client.table.side_effect

        def table_with_ledger(name):
            if name == "dm_sent_articles" and name not in mocks:
                t = MagicMock()
                t.select.return_value = t
                t.eq.return_value = t
                t.gte.return_value = t

                def _exec(*a, **kw):
                    return MagicMock(
                        data=self._ledger_rows(
                            [
                                ("dup-a", NOW - timedelta(hours=2)),
                            ]
                        )
                    )

                t.execute.side_effect = _exec
                mocks[name] = t
                return t
            return orig_side_effect(name)

        sb.client.table.side_effect = table_with_ledger

        result = await _build_recommendations(sb, None, "u", "d", rows)

        assert not result, (
            f"expected the already-delivered event to be suppressed, got "
            f"{[p['article']['id'] for p in result]}"
        )

    @pytest.mark.asyncio
    async def test_sends_outside_lookback_window_do_not_suppress(self):
        from app.tasks.proactive_recommendation import _build_recommendations

        rows = DUP_ROWS + [UNIQUE_ROW]
        sb = make_db(rows, pref_weights={"AI": 0.9}, rating_history=HISTORY)
        orig_side_effect = sb.client.table.side_effect
        mocks = {}

        def table_with_ledger(name):
            if name == "dm_sent_articles" and name not in mocks:
                t = MagicMock()
                t.select.return_value = t
                t.eq.return_value = t
                t.gte.return_value = t

                def _exec(*a, **kw):
                    return MagicMock(
                        data=self._ledger_rows(
                            [
                                ("dup-a", NOW - timedelta(days=30)),  # outside 7d window
                            ]
                        )
                    )

                t.execute.side_effect = _exec
                mocks[name] = t
                return t
            return orig_side_effect(name)

        sb.client.table.side_effect = table_with_ledger

        result = await _build_recommendations(sb, None, "u", "d", rows)
        ids = [p["article"]["id"] for p in result]
        assert "uni-1" in ids

    @pytest.mark.asyncio
    async def test_ledger_read_failure_fails_open(self, caplog):
        """Ledger down must not block delivery (same posture as digest side)."""
        import logging

        from app.tasks.proactive_recommendation import _build_recommendations

        rows = DUP_ROWS + [UNIQUE_ROW]
        sb = make_db(rows, pref_weights={"AI": 0.9}, rating_history=HISTORY)
        orig_side_effect = sb.client.table.side_effect
        mocks = {}

        def table_broken_ledger(name):
            if name == "dm_sent_articles" and name not in mocks:
                t = MagicMock()
                t.select.return_value = t
                t.eq.return_value = t
                t.gte.return_value = t
                t.execute.side_effect = RuntimeError("ledger unavailable")
                mocks[name] = t
                return t
            return orig_side_effect(name)

        sb.client.table.side_effect = table_broken_ledger

        with caplog.at_level(logging.WARNING):
            result = await _build_recommendations(sb, None, "u", "d", rows)

        ids = [p["article"]["id"] for p in result]
        assert "uni-1" in ids  # delivery went through despite ledger failure
        assert any("dm_sent_articles lookup failed" in r.message for r in caplog.records)

    def test_split_bookkeeps_skip_volume(self):
        from app.tasks.proactive_recommendation import _split_already_sent_events

        payloads = [
            {"article": {"id": "rep-1", "sources": [{"article_id": "src-b"}]}},
            {"article": {"id": "rep-2", "sources": []}},
        ]
        kept, skipped = _split_already_sent_events(payloads, ["src-b"])
        assert [p["article"]["id"] for p in kept] == ["rep-2"]
        assert skipped == 1

    @pytest.mark.asyncio
    async def test_skip_volume_booked_into_metrics(self, caplog):
        """dedup skips appear in the same suppress metrics family in logs."""
        import logging

        from app.tasks.proactive_recommendation import _build_recommendations

        rows = DUP_ROWS + [UNIQUE_ROW]
        sb = make_db(rows, pref_weights={"AI": 0.9}, rating_history=HISTORY)
        orig_side_effect = sb.client.table.side_effect
        mocks = {}

        def table_with_ledger(name):
            if name == "dm_sent_articles" and name not in mocks:
                t = MagicMock()
                t.select.return_value = t
                t.eq.return_value = t
                t.gte.return_value = t

                def _exec(*a, **kw):
                    return MagicMock(
                        data=self._ledger_rows(
                            [
                                ("dup-a", NOW - timedelta(hours=2)),
                                ("uni-1", NOW - timedelta(hours=1)),
                            ]
                        )
                    )

                t.execute.side_effect = _exec
                mocks[name] = t
                return t
            return orig_side_effect(name)

        sb.client.table.side_effect = table_with_ledger

        with caplog.at_level(logging.INFO):
            await _build_recommendations(sb, None, "u", "d", rows)

        joined = "\n".join(r.getMessage() for r in caplog.records)
        assert "suppressed already-sent" in joined

    @pytest.mark.asyncio
    async def test_learning_path_tagged_as_separate_lane(self):
        from app.tasks.proactive_recommendation import _build_recommendations

        rows = list(DUP_ROWS)
        sb = make_db(rows, pref_weights={"AI": 0.9}, rating_history=HISTORY)
        lp_item = {
            "article": {**DUP_ROWS[1], "id": "lp-1"},
            "reason": "符合你的「Python」學習路徑 - 基礎 階段",
            "user_id": "u",
        }

        with patch.object(
            __import__("app.tasks.proactive_recommendation", fromlist=["x"]),
            "_get_learning_path_articles",
            new=AsyncMock(return_value=[lp_item]),
        ):
            result = await _build_recommendations(sb, None, "u", "d", rows)

        kinds = {p["delivery_kind"] for p in result}
        assert "learning_path" in kinds and "scored_event" in kinds
        lp_payload = next(p for p in result if p["delivery_kind"] == "learning_path")
        # reason must NOT claim score-gate passage: no scoring language
        assert "評分" not in lp_payload["reason"]
        assert "學習路徑" in lp_payload["reason"]


# --------------------------------------------------------------------------- #
# Legacy fallback quality gate


def _legacy_adjuster(scores_by_id):
    adj = MagicMock()

    async def score_articles(user_id, articles):
        return [
            {**a, "preference_score": scores_by_id[a["id"]]}
            for a in sorted(articles, key=lambda x: -scores_by_id[x["id"]])
        ]

    adj.score_articles = AsyncMock(side_effect=score_articles)
    return adj


class TestLegacyFallbackGate:
    @pytest.mark.asyncio
    async def test_below_min_score_candidates_are_blocked(self):
        from app.tasks import proactive_recommendation as pr

        rows = [
            {**DUP_ROWS[0], "id": "low-1"},
            {**DUP_ROWS[1], "id": "low-2"},
            {**UNIQUE_ROW, "id": "high-1"},
        ]
        sb = make_db(rows, pref_weights={}, rating_history=HISTORY)
        adjuster = _legacy_adjuster({"low-1": 0.10, "low-2": 0.20, "high-1": 0.55})

        with (
            patch.object(pr, "_get_learning_path_articles", new=AsyncMock(return_value=[])),
            patch.dict("os.environ", {"EVENT_AGGREGATION_ENABLED": "0"}),
        ):
            result = await pr._build_recommendations(sb, adjuster, "u", "d", rows)

        ids = [p["article"]["id"] for p in result]
        assert "high-1" in ids
        assert "low-1" not in ids and "low-2" not in ids

    @pytest.mark.asyncio
    async def test_all_blocked_returns_empty_and_logs_distribution(self, caplog):
        import logging

        from app.tasks import proactive_recommendation as pr

        rows = [{**DUP_ROWS[0], "id": "low-1"}, {**DUP_ROWS[1], "id": "low-2"}]
        sb = make_db(rows, pref_weights={}, rating_history=HISTORY)
        adjuster = _legacy_adjuster({"low-1": 0.11, "low-2": 0.22})

        with (
            patch.object(pr, "_get_learning_path_articles", new=AsyncMock(return_value=[])),
            patch.dict("os.environ", {"EVENT_AGGREGATION_ENABLED": "0"}),
            caplog.at_level(logging.WARNING),
        ):
            result = await pr._build_recommendations(sb, adjuster, "u", "d", rows)

        assert result == []
        joined = "\n".join(r.getMessage() for r in caplog.records)
        assert "vetoed ALL 2 candidates" in joined
        assert "0.22" in joined and "0.11" in joined  # blocked score distribution

    @pytest.mark.asyncio
    async def test_tinkering_only_arm_gated_by_ti_proxy(self):
        """No history + no summary: bare tinkering_index arm gated by ti/5."""
        from app.tasks import proactive_recommendation as pr

        low_ti = {**UNIQUE_ROW, "id": "ti-low", "tinkering_index": 1}
        high_ti = {**UNIQUE_ROW, "id": "ti-high", "tinkering_index": 4}
        rows = [dict(low_ti), dict(high_ti)]
        sb = make_db(rows, pref_weights=None, rating_history=[])
        adjuster = MagicMock()

        with (
            patch.object(pr, "_get_learning_path_articles", new=AsyncMock(return_value=[])),
            patch.dict("os.environ", {"EVENT_AGGREGATION_ENABLED": "0"}),
        ):
            result = await pr._build_recommendations(sb, adjuster, "u", "d", rows)

        ids = [p["article"]["id"] for p in result]
        assert "ti-high" in ids and "ti-low" not in ids
        adjuster.score_articles.assert_not_called()


# --------------------------------------------------------------------------- #
# Empty payload (min_score) → DM must not be sent at job level


class TestEmptyPayloadNoDm:
    @pytest.mark.asyncio
    async def test_below_threshold_events_never_send_dm(self):
        from app.tasks import proactive_recommendation as pr

        low_row = {
            "id": "low-9",
            "title": "old low-value chatter",
            "url": "https://l.example/9",
            "published_at": (NOW - timedelta(days=30)).isoformat(),
            "tinkering_index": 1,
            "content_type": "opinion",
            "embedding": _vec(777),
            "ai_summary": "",
            "feed_name": "LowSignal",
            "category": "Misc",
        }
        sb = make_db([low_row], pref_weights={}, rating_history=[])
        users_tbl = sb.client.table("users")
        users_state_data = [{"id": "u-1", "discord_id": "12345"}]
        # rewire the persistent builder so 'users' serves this snapshot
        orig_side_effect = sb.client.table.side_effect

        def table_with_users(name):
            if name == "users":
                users_tbl.execute.side_effect = lambda *a, **kw: MagicMock(
                    data=list(users_state_data)
                )
                return users_tbl
            return orig_side_effect(name)

        sb.client.table.side_effect = table_with_users

        svc = MagicMock(return_value=sb)
        sb.get_or_create_user = AsyncMock(return_value="u-1")
        sb.client.table("user_subscriptions").execute.side_effect = lambda: MagicMock(
            data=[{"feed_id": "source"}]
        )
        low_row.update(feed_id="source", feeds={"category": "Misc", "name": "LowSignal"})
        fake_bot = MagicMock()
        fake_bot.is_ready.return_value = True

        with (
            patch.object(pr, "SupabaseService", svc),
            patch("app.bot.client.bot", fake_bot),
            patch("app.services.dm_notification_service.SupabaseService", return_value=sb),
            patch(
                "app.services.dm_notification_service.delivery_settings",
                AsyncMock(return_value=("daily", 1)),
            ),
            patch.dict("os.environ", {"EVENT_AGGREGATION_ENABLED": "1"}),
        ):
            await pr.proactive_recommendation_job(["low-9"])

        # Even if the watch-user query includes this recipient, there is no
        # call to Discord for a stale, unrequested article.
        fake_bot.fetch_user.assert_not_called()
        users_tbl.update.assert_not_called()  # cooldown bookkeeping untouched
