"""Central Groq model selection (single source of truth).

Background:
    The llama family ("llama-3.1-8b-instant", "llama-3.3-70b-versatile") was
    removed from our Groq account's catalog, while 12+ files hardcoded those
    names as module constants or inline strings. Any catalog change therefore
    silently broke ingestion and QA — articles stopped being analyzed and were
    dropped instead of surfacing an error.

Defaults (2026-12-02 offline A/B against the live Groq catalog, verbatim
production prompts, n=18 JSON-eval + n=12 summary calls per candidate):

    | model              | API hard-fail | schema OK          | median latency |
    |--------------------|---------------|--------------------|----------------|
    | qwen/qwen3.8-27b   | 0/18          | 18/18              | ~7 s           |
    | openai/gpt-oss-120b| 4/18 (400 in  | 14/14 when parsed  | ~22 s          |
    |                    | json mode)    |                    |                |

Summary-length contract (<=200 chars): qwen complied on 12/12 runs,
gpt-oss-120b only on 6/12 (avg 237 chars). Both write fluent Traditional
Chinese; both expose a 131k-token context window.

Both tiers therefore default to qwen/qwen3.8-27b; GROQ_FAST_MODEL /
GROQ_SMART_MODEL env vars allow switching per environment without code
changes (e.g. set GROQ_SMART_MODEL=openai/gpt-oss-120b when longer-form
output is acceptable).
"""

from __future__ import annotations

import os

DEFAULT_FAST_MODEL = "qwen/qwen3.8-27b"
# Documented alternative for the smart tier (works today; produces longer
# output, half of summary runs exceeded the 200-char contract in our A/B).
ALT_SMART_MODEL = "openai/gpt-oss-120b"

# Production defaults keep one validated model on both tiers.
_DEFAULT_BOTH = DEFAULT_FAST_MODEL


def fast_model() -> str:
    """Model for quick structured tasks (evaluation/classification/parsing)."""
    try:
        from app.core.config import settings

        if settings is not None:
            return settings.groq_fast_model
    except Exception:  # pragma: no cover - settings load failure already logged
        pass
    return os.getenv("GROQ_FAST_MODEL", _DEFAULT_BOTH)


def smart_model() -> str:
    """Model for long-form generation (summaries/QA answers/extraction)."""
    try:
        from app.core.config import settings

        if settings is not None:
            return settings.groq_smart_model
    except Exception:  # pragma: no cover
        pass
    return os.getenv("GROQ_SMART_MODEL", _DEFAULT_BOTH)
