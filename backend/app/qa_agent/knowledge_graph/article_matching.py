"""Pick the articles worth reading for a knowledge graph topic."""

import re
from typing import Any

# Measured on production topics: articles on the topic score 0.45 to 0.6, and
# unrelated ones reach 0.42. Between the two, the title has to name the subject.
STRONG_SIMILARITY = 0.45
TAG_SIMILARITY = 0.37
MIN_SIMILARITY = 0.33

_GENERIC_TAGS = {
    "advanced",
    "applications",
    "basics",
    "best practices",
    "concepts",
    "design",
    "fundamentals",
    "getting started",
    "introduction",
    "management",
    "organization",
    "overview",
    "patterns",
    "practice",
    "practices",
    "syntax",
    "tools",
    "types",
    "usage",
}


def _words(value: str) -> str:
    return re.sub(r"[-_]+", " ", value).strip()


def mentions(term: str, text: str) -> bool:
    """Whole-word match, so "Go" does not match "Google"."""
    pattern = rf"(?<![A-Za-z0-9]){re.escape(term)}(?![A-Za-z0-9])"
    return re.search(pattern, text, re.IGNORECASE) is not None


def subject_tags(tags: list[str] | None) -> list[str]:
    words = (_words(tag) for tag in tags or [])
    return [word for word in words if word.lower() not in _GENERIC_TAGS]


def is_relevant(article: dict[str, Any], domain: str, tags: list[str] | None) -> bool:
    similarity = float(article.get("similarity") or 0)
    title = article.get("title") or ""
    if similarity >= STRONG_SIMILARITY:
        return True
    if similarity >= MIN_SIMILARITY and mentions(_words(domain), title):
        return True
    return similarity >= TAG_SIMILARITY and any(mentions(tag, title) for tag in subject_tags(tags))
