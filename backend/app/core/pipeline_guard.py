"""Zero-output detection for the fetch pipeline (silent data loss guard).

Context: the production outage of Aug-Dec 2026 (four months of "healthy"
scheduler with zero article insertions) showed that liveness probes cannot
detect a batch pipeline that drops its payload when an upstream dependency
fails. The minimal countermeasure agreed on is per-run batch accounting in
scheduler health plus an explicit zero-output alarm condition:

    new articles exist AND zero rows persisted -> critical signal

Articles dropped because LLM analysis failed are counted as
``analysis_failed``, never folded into generic ``skipped`` numbers — a
filtered article must remain visible in the accounting.

Function-only, no shared state: callers own their counters.
"""

from __future__ import annotations


def should_alert_zero_output(new_article_count: int, inserted_count: int) -> bool:
    """Return True when a run ingested new articles but persisted none.

    A run where ``new_article_count == 0`` (no fresh content after
    deduplication) must NOT trigger the alarm: slow news periods and
    all-duplicate cycles are normal operation, not data loss.
    """
    return new_article_count > 0 and inserted_count == 0


def next_consecutive_zero_run(
    current_count: int,
    new_article_count: int,
    inserted_count: int,
) -> int:
    """Advance the consecutive-zero-insert streak for one finished run."""
    if should_alert_zero_output(new_article_count, inserted_count):
        return current_count + 1
    return 0


def batch_accounting_closes(
    fetched_count: int,
    analysis_success_count: int,
    analysis_failed_count: int,
    intentionally_skipped_count: int = 0,
) -> bool:
    """Conservation check: every fetched article must have an accounted fate.

    True when ``analysis_success + analysis_failed + skipped`` explains all
    fetched articles. Mismatch means some stage silently swallowed items.
    """
    accounted = analysis_success_count + analysis_failed_count + intentionally_skipped_count
    return fetched_count == accounted
