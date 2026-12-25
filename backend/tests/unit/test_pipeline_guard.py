"""Tests for pipeline zero-output guard and run accounting.

Regression evidence for the Aug-Dec 2026 silent-data-loss outage:
new articles ingested while nothing persisted must raise a critical signal,
and LLM analysis failures must be counted distinctly from generic skips.
Covers the four scenarios agreed on for the final-project minimal version:

    no new articles | all duplicates | all analysis failed | partial success
"""

import logging
from copy import deepcopy
from datetime import UTC, datetime

import pytest

from app.core.pipeline_guard import (
    batch_accounting_closes,
    next_consecutive_zero_run,
    should_alert_zero_output,
)
from app.tasks._fetch_job import _scheduler_health, record_run_outcome

DEFAULT_HEALTH = {
    "last_execution_time": None,
    "last_articles_processed": 0,
    "last_failed_operations": 0,
    "last_total_operations": 0,
    "last_unpersisted_articles": 0,
    "last_run": {},
    "totals": {
        "runs": 0,
        "fetched_new": 0,
        "inserted": 0,
        "insert_updated": 0,
        "insert_failed": 0,
        "analysis_failed": 0,
        "reprocessed": 0,
    },
    "consecutive_zero_insert_runs": 0,
    "last_successful_insert_at": None,
}


@pytest.fixture(autouse=True)
def reset_health_state():
    """Give each test a pristine shared health dict (deep copy: nested totals)."""
    _scheduler_health.clear()
    _scheduler_health.update(deepcopy(DEFAULT_HEALTH))
    yield
    _scheduler_health.clear()
    _scheduler_health.update(deepcopy(DEFAULT_HEALTH))


# ---------------------------------------------------------------------------
# should_alert_zero_output


def test_no_new_articles_never_alarms():
    assert should_alert_zero_output(new_article_count=0, inserted_count=0) is False


def test_all_duplicates_never_alarms():
    # new == 0 after dedup is a normal slow-news cycle, not data loss
    assert should_alert_zero_output(new_article_count=0, inserted_count=0) is False


def test_new_but_zero_inserted_alarms():
    assert should_alert_zero_output(new_article_count=39, inserted_count=0) is True


def test_partial_success_does_not_alarm():
    assert should_alert_zero_output(new_article_count=20, inserted_count=5) is False


def test_full_success_does_not_alarm():
    assert should_alert_zero_output(new_article_count=42, inserted_count=42) is False


# ---------------------------------------------------------------------------
# consecutive zero-insert streak


def test_streak_increments_only_on_zero_output_runs():
    run = next_consecutive_zero_run(0, 39, 0)
    assert run == 1
    run = next_consecutive_zero_run(run, 10, 0)
    assert run == 2


def test_streak_resets_on_successful_insert():
    assert next_consecutive_zero_run(3, 10, 4) == 0


def test_idle_run_resets_streak():
    # a run with no new content is not part of a failure streak
    assert next_consecutive_zero_run(2, 0, 0) == 0


# ---------------------------------------------------------------------------
# record_run_outcome accounting


def test_record_full_success_run(caplog):
    when = datetime.now(UTC)
    with caplog.at_level(logging.WARNING, logger="app.tasks._fetch_job"):
        stats = record_run_outcome(
            fetched_new=50,
            inserted=48,
            insert_updated=2,
            insert_failed=0,
            analysis_failed=0,
            reprocessed=0,
            execution_time=when,
        )

    assert stats["fetched_new"] == 50
    assert _scheduler_health["last_run"]["inserted"] == 48
    assert _scheduler_health["last_failed_operations"] == 0
    assert _scheduler_health["consecutive_zero_insert_runs"] == 0
    assert _scheduler_health["last_successful_insert_at"] == when.isoformat()
    assert _scheduler_health["totals"]["runs"] == 1
    assert _scheduler_health["totals"]["inserted"] == 48
    assert not any("zero_output_batch" in r.message for r in caplog.records)


def test_record_silent_data_loss_run_emits_critical(caplog):
    when = datetime.now(UTC)
    with caplog.at_level(logging.CRITICAL, logger="app.tasks._fetch_job"):
        record_run_outcome(
            fetched_new=40,
            inserted=0,
            insert_updated=0,
            insert_failed=0,
            analysis_failed=40,
            reprocessed=0,
            execution_time=when,
        )

    zero_logs = [r for r in caplog.records if r.message.startswith("zero_output_batch")]
    assert len(zero_logs) == 1
    extra = zero_logs[0].__dict__
    assert extra["fetched_new"] == 40
    assert extra["analysis_failed"] == 40
    assert _scheduler_health["last_run"]["analysis_failed"] == 40
    # analysis failures count as failed operations, never vanish into skips
    assert _scheduler_health["last_failed_operations"] == 40
    assert _scheduler_health["consecutive_zero_insert_runs"] == 1
    assert _scheduler_health["last_successful_insert_at"] is None


def test_streak_accumulates_across_runs_and_clears_after_recovery():
    t = datetime.now(UTC)
    for _ in range(3):
        record_run_outcome(
            fetched_new=30,
            inserted=0,
            insert_updated=0,
            insert_failed=0,
            analysis_failed=30,
            reprocessed=0,
            execution_time=t,
        )
    assert _scheduler_health["consecutive_zero_insert_runs"] == 3
    assert _scheduler_health["totals"]["analysis_failed"] == 90

    record_run_outcome(
        fetched_new=12,
        inserted=12,
        insert_updated=0,
        insert_failed=0,
        analysis_failed=0,
        reprocessed=0,
        execution_time=t,
    )
    assert _scheduler_health["consecutive_zero_insert_runs"] == 0
    assert _scheduler_health["totals"]["runs"] == 4


def test_idle_run_is_accounted_without_alarm(caplog):
    with caplog.at_level(logging.CRITICAL, logger="app.tasks._fetch_job"):
        record_run_outcome(
            fetched_new=0,
            inserted=0,
            insert_updated=0,
            insert_failed=0,
            analysis_failed=0,
            reprocessed=0,
        )
    assert _scheduler_health["totals"]["runs"] == 1
    assert not any("zero_output_batch" in r.message for r in caplog.records)


def test_reprocess_only_run_does_not_alarm():
    # recovery path touched the DB but fetched nothing new: no alarm expected
    t = datetime.now(UTC)
    stats = record_run_outcome(
        fetched_new=0,
        inserted=0,
        insert_updated=7,
        insert_failed=0,
        analysis_failed=0,
        reprocessed=7,
        execution_time=t,
    )
    assert stats["reprocessed"] == 7
    assert _scheduler_health["totals"]["reprocessed"] == 7
    assert _scheduler_health["consecutive_zero_insert_runs"] == 0


# ---------------------------------------------------------------------------
# conservation check helper


def test_batch_accounting_closes_on_complete_fates():
    assert batch_accounting_closes(
        fetched_count=40, analysis_success_count=36, analysis_failed_count=4
    )


def test_batch_accounting_detects_swallowed_articles():
    assert (
        batch_accounting_closes(
            fetched_count=40, analysis_success_count=36, analysis_failed_count=0
        )
        is False
    )
