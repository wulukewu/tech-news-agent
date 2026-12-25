"""Choose the few new articles a user should know about today.

Works from what is already stored, so opening the page costs no AI quota.
"""

import re
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from pydantic import BaseModel

from app.schemas.article import ArticleResponse

MAX_PICKS = 5
MIN_PICKS = 3
MAX_PER_CATEGORY = 2
# Fewer saved articles than this say little about what somebody likes.
MIN_SAVED = 3
# The shortest of these, in days, that has enough to choose from.
WINDOWS = (1, 3, 7)

_COLUMNS = (
    "id, title, url, published_at, tinkering_index, ai_summary, actionable_takeaway, "
    "reading_guide, feed_id, feeds!inner(name, category)"
)


class PickReason(BaseModel):
    """Why this article was chosen for this user; only things that are true of them."""

    kind: Literal["goal", "saved"]
    value: str
    count: int | None = None


class TodayPick(ArticleResponse):
    reason: PickReason | None = None


class TodayPicks(BaseModel):
    articles: list[TodayPick]
    # New articles from the user's sources within the window
    total: int
    days: int


def _now() -> datetime:
    return datetime.now(UTC)


def _published(row: dict[str, Any]) -> datetime:
    moment = datetime.fromisoformat(row["published_at"].replace("Z", "+00:00"))
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _mentions(row: dict[str, Any], skill: str) -> bool:
    text = f"{row['title']} {(row.get('reading_guide') or {}).get('verdict') or ''}"
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(skill)}(?![a-z0-9])", text, re.IGNORECASE))


def _reason(row: dict[str, Any], skills: list[str], saved: Counter[str]) -> PickReason | None:
    for skill in skills:
        if _mentions(row, skill):
            return PickReason(kind="goal", value=skill)
    category = row["feeds"]["category"]
    if saved[category] >= MIN_SAVED:
        return PickReason(kind="saved", value=category, count=saved[category])
    return None


def choose(
    rows: list[dict[str, Any]], skills: list[str], saved: Counter[str], now: datetime
) -> list[tuple[dict[str, Any], PickReason | None]]:
    """The best rows, without letting one source or topic take over."""

    def score(row: dict[str, Any]) -> float:
        guide = row.get("reading_guide") or {}
        age_days = (now - _published(row)).total_seconds() / 86400
        return (
            (3 if any(_mentions(row, skill) for skill in skills) else 0)
            + 0.4 * min(saved[row["feeds"]["category"]], 5)
            + (1.5 if guide.get("verdict") else 0)
            # Above passing news, but not ever harder: expert level is no merit in itself.
            + 0.2 * min(row.get("tinkering_index") or 1, 3)
            - 0.3 * age_days
        )

    picks: list[dict[str, Any]] = []
    feeds: set[str] = set()
    categories: Counter[str] = Counter()
    for row in sorted(rows, key=score, reverse=True):
        category = row["feeds"]["category"]
        if row["feed_id"] in feeds or categories[category] >= MAX_PER_CATEGORY:
            continue
        picks.append(row)
        feeds.add(row["feed_id"])
        categories[category] += 1
        if len(picks) == MAX_PICKS:
            break
    return [(row, _reason(row, skills, saved)) for row in picks]


def get_today_picks(client: Any, user_id: str) -> TodayPicks:
    def mine(table: str, columns: str) -> Any:
        return client.table(table).select(columns).eq("user_id", user_id)

    feed_ids = [row["feed_id"] for row in mine("user_subscriptions", "feed_id").execute().data]
    if not feed_ids:
        return TodayPicks(articles=[], total=0, days=WINDOWS[0])

    now = _now()
    rows = (
        client.table("articles")
        .select(_COLUMNS)
        .in_("feed_id", feed_ids)
        .not_.is_("tinkering_index", "null")
        .gte("published_at", (now - timedelta(days=WINDOWS[-1])).isoformat())
        .lte("published_at", now.isoformat())
        .order("published_at", desc=True)
        .limit(300)
        .execute()
    ).data
    listed = mine("reading_list", "article_id, status, articles(feeds(category))").execute().data
    status = {row["article_id"]: row["status"] for row in listed}
    saved = Counter(
        category
        for row in listed
        if (category := ((row.get("articles") or {}).get("feeds") or {}).get("category"))
    )
    goals = mine("learning_goals", "target_skill").eq("status", "active").execute().data
    skills = [goal["target_skill"] for goal in goals if goal["target_skill"]]

    recent: list[dict[str, Any]] = []
    picks: list[tuple[dict[str, Any], PickReason | None]] = []
    days = WINDOWS[0]
    for days in WINDOWS:
        recent = [row for row in rows if _published(row) >= now - timedelta(days=days)]
        unread = [row for row in recent if status.get(row["id"]) not in ("Read", "Archived")]
        picks = choose(unread, skills, saved, now)
        if len(picks) >= MIN_PICKS:
            break

    return TodayPicks(
        articles=[
            TodayPick(
                **{k: v for k, v in row.items() if k not in ("feeds", "feed_id")},
                feed_name=row["feeds"]["name"],
                category=row["feeds"]["category"],
                is_in_reading_list=row["id"] in status,
                read_status=status.get(row["id"]),
                reason=reason,
            )
            for row, reason in picks
        ],
        total=len(recent),
        days=days,
    )
