"""
Weekly insights run in the background:

- start_background returns at once while the pipeline is still running
- a second trigger returns the running job instead of starting another
- a pipeline or save failure marks the record as failed
- a pending record with no heartbeat is reported failed and can be retried
- the API scopes jobs to current_user["user_id"] and answers 202
"""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.qa_agent.weekly_insights import report_generator as module


class FakeTable:
    """Just enough of the supabase query builder for the weekly_insights table."""

    def __init__(self):
        self.rows: list[dict] = []

    def table(self, _name):
        return FakeQuery(self)


class FakeQuery:
    def __init__(self, store):
        self.store = store
        self.filters = []
        self.action = ("select", None)

    def select(self, *_a):
        return self

    def insert(self, row):
        self.action = ("insert", row)
        return self

    def update(self, values):
        self.action = ("update", values)
        return self

    def eq(self, key, value):
        self.filters.append((key, value))
        return self

    def is_(self, key, _value):
        self.filters.append((key, None))
        return self

    def order(self, *_a, **_kw):
        return self

    def limit(self, _n):
        return self

    def execute(self):
        kind, payload = self.action
        if kind == "insert":
            row = {"id": str(uuid4()), "created_at": datetime.now(UTC).isoformat(), **payload}
            self.store.rows.insert(0, row)
            return MagicMock(data=[row])
        matched = [r for r in self.store.rows if all(r.get(k) == v for k, v in self.filters)]
        if kind == "update":
            for r in matched:
                r.update(payload)
        return MagicMock(data=[dict(r) for r in matched])


def make_generator(store, pipeline):
    generator = module.InsightReportGenerator.__new__(module.InsightReportGenerator)
    generator.supabase = MagicMock(client=store)
    generator._run_pipeline = pipeline
    return generator


def report():
    return {
        "period_start": "2026-01-01T00:00:00+00:00",
        "period_end": "2026-01-08T00:00:00+00:00",
        "article_count": 3,
        "executive_summary": "s",
        "clusters": [],
        "trends": [],
        "missed_articles": [],
        "trend_data": [],
    }


async def finish_tasks():
    await asyncio.gather(*list(module._background_tasks))


@pytest.mark.asyncio
async def test_start_returns_before_pipeline_finishes():
    store, release = FakeTable(), asyncio.Event()

    async def pipeline(**_kw):
        await release.wait()
        return report()

    job = await make_generator(store, pipeline).start_background(user_id="u1")

    assert job["status"] == "pending"
    assert store.rows[0]["status"] == "pending"
    release.set()
    await finish_tasks()
    assert store.rows[0]["status"] == "completed"
    assert store.rows[0]["id"] == job["id"]


@pytest.mark.asyncio
async def test_second_trigger_reuses_running_job():
    store, release = FakeTable(), asyncio.Event()
    calls = 0

    async def pipeline(**_kw):
        nonlocal calls
        calls += 1
        await release.wait()
        return report()

    generator = make_generator(store, pipeline)
    first = await generator.start_background(user_id="u1")
    second = await generator.start_background(user_id="u1")

    assert second["id"] == first["id"]
    release.set()
    await finish_tasks()
    assert calls == 1
    assert len(store.rows) == 1


@pytest.mark.asyncio
async def test_pipeline_failure_marks_failed():
    store = FakeTable()

    async def pipeline(**_kw):
        raise RuntimeError("boom")

    generator = make_generator(store, pipeline)
    await generator.start_background(user_id="u1")
    await finish_tasks()

    assert store.rows[0]["status"] == "failed"
    assert (await generator.get_latest_job("u1"))["status"] == "failed"


@pytest.mark.asyncio
async def test_save_failure_marks_failed():
    store = FakeTable()

    async def pipeline(**_kw):
        return report()

    generator = make_generator(store, pipeline)
    generator._save_report = AsyncMock(side_effect=RuntimeError("db down"))
    await generator.start_background(user_id="u1")
    await finish_tasks()

    assert store.rows[0]["status"] == "failed"


@pytest.mark.asyncio
async def test_stale_pending_is_failed_and_can_be_retried():
    store = FakeTable()
    old = datetime.now(UTC) - timedelta(minutes=module.STALE_PENDING_MINUTES + 1)
    store.rows.append(
        {"id": "dead", "user_id": "u1", "status": "pending", "started_at": old.isoformat()}
    )

    async def pipeline(**_kw):
        return report()

    job = await make_generator(store, pipeline).start_background(user_id="u1")
    await finish_tasks()

    assert job["id"] != "dead"
    assert next(r for r in store.rows if r["id"] == "dead")["status"] == "failed"


@pytest.mark.asyncio
async def test_api_uses_user_id_from_token():
    from app.api import weekly_insights as api

    user_id = uuid4()
    with patch.object(api, "InsightReportGenerator") as cls:
        cls.return_value.start_background = AsyncMock(
            return_value={"id": "r1", "status": "pending"}
        )
        response = await api.generate_weekly_insights(
            api.GenerateRequest(), current_user={"user_id": user_id, "discord_id": "1"}
        )

    assert cls.return_value.start_background.await_args.kwargs["user_id"] == str(user_id)
    assert response.data["status"] == "pending"
    route = next(r for r in api.router.routes if r.path == "/weekly-insights/generate")
    assert route.status_code == 202
