"""Zero-output detection for the fetch pipeline (silent data loss guard).

From 2026-08-17 to 2026-12-02 every article failed AI analysis and was dropped
while the scheduler reported success. Each run is now accounted for in the
scheduler health, with an explicit alarm condition:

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
