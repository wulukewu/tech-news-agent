"""Articles stored without an embedding are embedded later, and nothing else is touched."""

import logging
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services import embedding_backfill
from app.services.embedding_backfill import backfill_missing_embeddings
from app.tasks import _jobs, scheduler

VECTOR = [0.1] * 1024


class FakeArticles:
    """Just enough of the Supabase query builder to apply the real filters."""

    def __init__(self, rows):
        self.rows = rows

    def table(self, name):
        assert name == "articles"
        return FakeQuery(self.rows)


class FakeQuery:
    def __init__(self, rows):
        self.rows, self.values, self.count = rows, None, None

    def select(self, _columns):
        return self

    def update(self, values):
        self.values = values
        return self

    def eq(self, column, value):
        self.rows = [r for r in self.rows if r[column] == value]
        return self

    def is_(self, column, value):
        assert value == "null"
        self.rows = [r for r in self.rows if r[column] is None]
        return self

    def order(self, column, desc=False):
        self.rows = sorted(self.rows, key=lambda r: r[column], reverse=desc)
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    def execute(self):
        if self.values is not None:
            for row in self.rows:
                row.update(self.values)
        return MagicMock(data=[dict(r) for r in self.rows])


def article(number, embedding=None, summary="summary"):
    return {
        "id": str(number),
        "title": f"title {number}",
        "ai_summary": summary,
        "embedding": embedding,
        "created_at": f"2026-04-{number:02d}",
    }


@pytest.fixture
def embed():
    with patch.object(
        embedding_backfill, "embed_texts", AsyncMock(side_effect=lambda t: [VECTOR] * len(t))
    ) as mock:
        yield mock


async def test_only_missing_embeddings_are_written_newest_first(embed):
    rows = [article(1), article(2, embedding=[9.0]), article(3, summary=None)]
    assert await backfill_missing_embeddings(FakeArticles(rows)) == (2, 2)
    assert [r["embedding"] for r in rows] == [VECTOR, [9.0], VECTOR]
    embed.assert_awaited_once_with(["title 3 ", "title 1 summary"])


async def test_nothing_missing_makes_no_api_call(embed):
    assert await backfill_missing_embeddings(FakeArticles([article(1, [9.0])])) == (0, 0)
    embed.assert_not_awaited()


async def test_embedding_set_in_the_meantime_is_kept():
    rows = [article(1)]

    async def slow_embed(texts):
        rows[0]["embedding"] = [9.0]
        return [VECTOR]

    with patch.object(embedding_backfill, "embed_texts", slow_embed):
        assert await backfill_missing_embeddings(FakeArticles(rows)) == (0, 1)
    assert rows[0]["embedding"] == [9.0]


async def test_batches_are_throttled_and_limited(embed):
    rows = [article(n) for n in range(1, 8)]
    with patch.object(embedding_backfill.asyncio, "sleep", AsyncMock()) as sleep:
        result = await backfill_missing_embeddings(
            FakeArticles(rows), limit=5, batch_size=2, pause_seconds=30
        )
    assert result == (5, 5)
    assert [len(call.args[0]) for call in embed.await_args_list] == [2, 2, 1]
    assert [call.args[0] for call in sleep.await_args_list] == [30, 30]


@pytest.mark.parametrize("bad", [[None, None], [VECTOR]])
async def test_failed_or_incomplete_batch_is_left_for_next_time(bad):
    rows = [article(n) for n in range(1, 5)]
    with patch.object(
        embedding_backfill, "embed_texts", AsyncMock(side_effect=[bad, [VECTOR] * 2])
    ):
        result = await backfill_missing_embeddings(
            FakeArticles(rows), batch_size=2, pause_seconds=0
        )
    assert result == (2, 4)
    assert [r["embedding"] for r in rows] == [VECTOR, VECTOR, None, None]


@pytest.mark.parametrize("outcome", [RuntimeError("database down"), (1, 3)])
async def test_job_reports_failures_without_raising(outcome, caplog):
    backfill = AsyncMock(side_effect=[outcome])
    with (
        patch.object(_jobs, "SupabaseService"),
        patch.object(embedding_backfill, "backfill_missing_embeddings", backfill),
        caplog.at_level(logging.ERROR),
    ):
        await _jobs.embedding_backfill_job()
    assert "Embedding backfill" in caplog.text


async def test_failed_embedding_request_is_logged_as_an_error(caplog):
    from app.services import voyage_embedding

    with (
        patch.object(voyage_embedding, "settings", MagicMock(voyage_api_key="key")),
        patch.object(voyage_embedding.httpx, "AsyncClient", side_effect=RuntimeError("429")),
        caplog.at_level(logging.ERROR),
    ):
        assert await voyage_embedding.embed_texts(["a", "b"]) == [None, None]
    assert "failed for 2 texts" in caplog.text


def test_job_is_scheduled_every_hour():
    with (
        patch.object(scheduler, "_scheduler", None),
        patch.object(scheduler, "_dynamic_scheduler", None),
    ):
        job = scheduler.setup_scheduler().get_job("embedding_backfill")
    assert job.func is _jobs.embedding_backfill_job
    assert "minute='40'" in str(job.trigger)
