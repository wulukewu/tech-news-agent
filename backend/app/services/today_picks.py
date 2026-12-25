"""Choose the few new articles a user should know about today.

Works from what is already stored, so opening the page costs no AI quota.
"""

import re
from collections import Counter
from collections.abc import Collection
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.article import ArticleResponse
from app.services.stack_service import get_items, mentions, related_names, split_version

MAX_PICKS = 5
MIN_PICKS = 3
MAX_PER_CATEGORY = 2
# Fewer saved articles than this say little about what somebody likes.
MIN_SAVED = 3
# The shortest of these, in days, that has enough to choose from.
WINDOWS = (2, 4, 7)
# Choosing 3 out of 4 is not choosing
MIN_TO_CHOOSE_FROM = 12

_COLUMNS = (
    "id, title, url, published_at, tinkering_index, ai_summary, actionable_takeaway, "
    "reading_guide, feed_id, feeds!inner(name, category)"
)


class PickReason(BaseModel):
    """Why this article was chosen; about the user only when it is true of them."""

    kind: Literal["stack", "goal", "saved", "security", "release"]
    value: str = ""
    count: int | None = None


class TodayPick(ArticleResponse):
    feed_id: UUID = Field(exclude=True)
    reason: PickReason | None = None


class TodayPicks(BaseModel):
    articles: list[TodayPick]
    # New articles from the user's sources within the window
    total: int
    days: int


_SECURITY = re.compile(
    r"\bCVE-|vulnerabilit|\bexploit|zero-day|\bsecurity (update|release|advisory)|漏洞", re.IGNORECASE
)
_RELEASE = re.compile(
    r"\b(announcing|introducing|released|release notes|is out|now available)\b"
    r"|[a-z]\S* v?\d+\.\d+(?!\S*%| ?(million|billion|x\b))",
    re.IGNORECASE,
)


def _now() -> datetime:
    return datetime.now(UTC)


def _published(row: dict[str, Any]) -> datetime:
    moment = datetime.fromisoformat(row["published_at"].replace("Z", "+00:00"))
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _mentions(row: dict[str, Any], name: str) -> bool:
    return mentions(
        f"{row['title']} {(row.get('reading_guide') or {}).get('verdict') or ''}", [name]
    )


def _reason(
    row: dict[str, Any], stack: list[str], skills: list[str], saved: Counter[str]
) -> PickReason | None:
    for name in stack:
        if any(_mentions(row, related) for related in related_names(name)):
            return PickReason(kind="stack", value=name)
    for skill in skills:
        if _mentions(row, skill):
            return PickReason(kind="goal", value=skill)
    category = row["feeds"]["category"]
    if saved[category] >= MIN_SAVED:
        return PickReason(kind="saved", value=category, count=saved[category])
    if _SECURITY.search(row["title"]):
        return PickReason(kind="security")
    if _RELEASE.search(row["title"]):
        return PickReason(kind="release")
    return None


def choose(
    rows: list[dict[str, Any]],
    stack: list[str],
    skills: list[str],
    saved: Counter[str],
    now: datetime,
) -> list[tuple[dict[str, Any], PickReason | None]]:
    """The best rows, without letting one source or topic take over."""

    wanted = [related for name in stack for related in related_names(name)] + skills

    def score(row: dict[str, Any]) -> float:
        guide = row.get("reading_guide") or {}
        age_days = (now - _published(row)).total_seconds() / 86400
        return (
            (3 if any(_mentions(row, name) for name in wanted) else 0)
            + 0.4 * min(saved[row["feeds"]["category"]], 5)
            + (1.5 if guide.get("verdict") else 0)
            + (1 if _SECURITY.search(row["title"]) else 0.6 if _RELEASE.search(row["title"]) else 0)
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
    return [(row, _reason(row, stack, skills, saved)) for row in picks]


def get_today_picks(
    client: Any,
    user_id: str,
    windows: tuple[int, ...] = WINDOWS,
    for_digest: bool = False,
    min_depth: int = 1,
    seen: Collection[str] = (),
) -> TodayPicks:
    """`for_digest` leaves out muted sources and articles already sent by direct message.

    `seen` are articles this page showed on an earlier day; they only fill up empty places.
    """

    def mine(table: str, columns: str) -> Any:
        return client.table(table).select(columns).eq("user_id", user_id)

    subscriptions = mine("user_subscriptions", "feed_id")
    if for_digest:
        subscriptions = subscriptions.eq("notification_enabled", True)
    feed_ids = [row["feed_id"] for row in subscriptions.execute().data]
    if not feed_ids:
        return TodayPicks(articles=[], total=0, days=windows[0])

    now = _now()
    rows = (
        client.table("articles")
        .select(_COLUMNS)
        .in_("feed_id", feed_ids)
        .gte("tinkering_index", min_depth)
        .gte("published_at", (now - timedelta(days=windows[-1])).isoformat())
        .lte("published_at", now.isoformat())
        .order("published_at", desc=True)
        .limit(300)
        .execute()
    ).data
    listed = mine("reading_list", "article_id, status, articles(feeds(category))").execute().data
    status = {row["article_id"]: row["status"] for row in listed}
    done = {article_id for article_id, state in status.items() if state in ("Read", "Archived")}
    if for_digest:
        sent = mine("dm_sent_articles", "article_id").gte(
            "sent_at", (now - timedelta(days=windows[-1] + 1)).isoformat()
        )
        done |= {row["article_id"] for row in sent.execute().data}
    saved = Counter(
        category
        for row in listed
        if (category := ((row.get("articles") or {}).get("feeds") or {}).get("category"))
    )
    goals = mine("learning_goals", "target_skill").eq("status", "active").execute().data
    skills = [goal["target_skill"] for goal in goals if goal["target_skill"]]
    stack = [split_version(item)[0] for item in get_items(client, user_id)]

    recent: list[dict[str, Any]] = []
    picks: list[tuple[dict[str, Any], PickReason | None]] = []
    unread: list[dict[str, Any]] = []
    days = windows[0]
    for days in windows:
        recent = [row for row in rows if _published(row) >= now - timedelta(days=days)]
        unread = [row for row in recent if row["id"] not in done]
        new = [row for row in unread if row["id"] not in seen]
        picks = choose(new, stack, skills, saved, now)
        if len(picks) >= MIN_PICKS and len(new) >= MIN_TO_CHOOSE_FROM:
            break
    if len(picks) < MIN_PICKS:
        picks = choose(unread, stack, skills, saved, now)

    return TodayPicks(
        articles=[
            TodayPick(
                **{k: v for k, v in row.items() if k != "feeds"},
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
