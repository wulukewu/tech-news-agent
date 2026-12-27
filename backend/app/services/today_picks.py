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

from app.schemas.article import ArticleResponse, current_guide
from app.services.discovery import Discovery, Memory, recall
from app.services.discovery_matching import evidence, headline_key, match, matches
from app.services.discovery_stage import StageFocus
from app.services.event_aggregation import jaccard, normalize_url, title_tokens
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
    "id, title, url, published_at, created_at, tinkering_index, ai_summary, actionable_takeaway, "
    "reading_guide, feed_id, feeds!inner(name, category)"
)


class PickReason(BaseModel):
    """Why this article was chosen; about the user only when it is true of them."""

    kind: Literal[
        "stack",
        "goal",
        "saved",
        "security",
        "release",
        "interest",
        "focus",
        "background",
        "topic",
        "watch",
        "open_source",
        "feedback",
        "coverage",
        "explore",
    ]
    value: str = ""
    count: int | None = None


class TodayPick(ArticleResponse):
    feed_id: UUID = Field(exclude=True)
    related_ids: list[str] = Field(default_factory=list, exclude=True)
    reason: PickReason | None = None


class TodayPicks(BaseModel):
    articles: list[TodayPick]
    learning_enabled: bool = Field(default=True, exclude=True)
    # New articles from the user's sources within the window
    total: int
    days: int


_SECURITY = re.compile(
    r"\bCVE-|vulnerabilit|\bexploit|zero-day|\bsecurity (update|release|advisory)|漏洞", re.IGNORECASE
)
_RELEASE = re.compile(
    r"\b(announcing|introducing|released|release notes|is out|now available)\b"
    r"|^[a-z]\S* v?\d+\.\d+(?:\.\d+)*[!！.。]?$",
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


def group_stories(rows: list[dict[str, Any]]) -> tuple[dict[str, str], Counter[str]]:
    """Group close headlines or syndicated links; count distinct subscribed sources."""
    story: dict[str, str] = {}
    urls: dict[str, str] = {}
    headlines: list[tuple[str, set[str], datetime, str]] = []
    sources: dict[str, set[str]] = {}
    for row in rows:
        url = normalize_url(row["url"])
        tokens = title_tokens(row["title"])
        published = _published(row)
        key = urls.get(url, row["id"])
        title = headline_key(row["title"])
        if url not in urls and (len(tokens) >= 3 or len(title) >= 8 or re.search(r"\d\.\d", title)):
            for other, words, date, other_title in headlines:
                if abs(published - date) > timedelta(days=2):
                    continue
                if title == other_title or (
                    min(len(tokens), len(words)) >= 3
                    and jaccard(tokens, words) >= 0.65
                    and re.findall(r"\d+(?:\.\d+)*", title)
                    == re.findall(r"\d+(?:\.\d+)*", other_title)
                ):
                    key = other
                    break
            else:
                headlines.append((key, tokens, published, title))
        story[row["id"]] = urls[url] = key
        sources.setdefault(key, set()).add(row["feed_id"])
    return story, Counter({key: len(names) for key, names in sources.items()})


def recent_deliveries(
    client: Any, user_id: str, since: datetime, candidates: list[dict[str, Any]]
) -> set[str]:
    """A sent story still counts after its source is muted or leaves the selection window."""
    ledger = (
        client.table("dm_sent_articles")
        .select(
            "article_id, related_ids, notification_type, articles(id, title, url, feed_id, published_at)"
        )
        .eq("user_id", user_id)
        .gte("sent_at", since.isoformat())
        .execute()
    ).data
    sent: set[str] = set()
    previous = []
    for entry in ledger or []:
        if not entry.get("article_id") or (entry.get("notification_type") or "").startswith(
            "pending:"
        ):
            continue
        sent.add(entry["article_id"])
        sent.update(entry.get("related_ids") or [])
        if article := entry.get("articles"):
            previous.append(article)
    if not sent:
        return set()
    # These historical rows are only comparison keys: they must never become
    # candidates, contribute to source counts, or be included in a DM link.
    rows = [
        {**row, "feed_id": row.get("feed_id") or row.get("feed_name")}
        for row in candidates
        if row.get("published_at")
    ]
    present = {row["id"] for row in rows}
    extra = [r for r in previous if r["id"] not in present and r.get("published_at")]
    if not extra:
        return sent
    stories, _ = group_stories([*extra, *rows])
    delivered = {stories[aid] for aid in sent if aid in stories}
    return sent | {aid for aid, key in stories.items() if key in delivered}


def choose(
    rows: list[dict[str, Any]],
    stack: list[str],
    skills: list[str],
    saved: Counter[str],
    now: datetime,
    discovery: Discovery | None = None,
    *,
    done: Collection[str] = (),
    for_digest: bool = False,
    watch_ids: Collection[str] | None = None,
    stage: StageFocus | None = None,
) -> list[tuple[dict[str, Any], PickReason | None]]:
    """The best rows, without letting one source or topic take over."""

    discovery = discovery or Discovery()
    signals = discovery.signals
    if not discovery.learning_enabled:
        saved = Counter()
    story, coverage = group_stories(rows)
    blocked = {story[aid] for aid in done if aid in story}
    if stage:
        blocked.update(story[aid] for aid in stage.done if aid in story)
    candidates: list[tuple[float, dict[str, Any], PickReason | None]] = []
    for row in rows:
        key = story[row["id"]]
        if key in blocked:
            continue
        # Filter before the feed cap: a higher-scoring unrelated story from
        # the same source must not displace the next learning task.
        if stage and not mentions(f"{row['title']} {evidence(row)}", stage.skills):
            continue
        instruction = match(discovery.memories, row)
        if instruction and instruction.kind == "avoid":
            continue
        category = row["feeds"]["category"]
        reason = _reason(row, stack, skills, saved)
        watched = instruction and instruction.kind in ("watch", "open_source")
        if watch_ids is not None and (not watched or row["id"] not in watch_ids):
            continue
        if (
            watch_ids is not None
            and instruction
            and instruction.updated_at
            and row.get("created_at")
            and datetime.fromisoformat(row["created_at"]) < instruction.updated_at
        ):
            continue
        if for_digest and not evidence(row).strip():
            continue
        if instruction and instruction.kind != "avoid":
            reason = PickReason(kind=instruction.kind, value=instruction.term)
        elif reason is None or reason.kind in ("saved", "release", "security"):
            if signals[category] >= 2:
                reason = PickReason(kind="feedback", value=category, count=signals[category])
            elif coverage[key] > 1:
                reason = PickReason(kind="coverage", count=coverage[key])
        guide = current_guide(row.get("reading_guide")) or {}
        age_days = (now - _published(row)).total_seconds() / 86400
        relevance = {
            "watch": 14,
            "open_source": 14,
            "focus": 5,
            "interest": 4,
            "background": 3,
            "topic": 3,
            "stack": 3,
            "goal": 3,
        }.get(reason.kind if reason else "", 0)
        if (
            for_digest
            and not relevance
            and (
                signals[category] <= -2
                or (
                    not reason
                    and not guide.get("verdict")
                    and (row.get("tinkering_index") or 1) < 3
                )
            )
        ):
            continue
        score = (
            relevance
            + 0.4 * min(saved[category], 5)
            + (0 if watched else 0.8 * max(-3, min(3, signals[category])))
            + 0.7 * min(coverage[key] - 1, 2)
            + (1.5 if guide.get("verdict") else 0)
            + (1 if _SECURITY.search(row["title"]) else 0.6 if _RELEASE.search(row["title"]) else 0)
            # Above passing news, but not ever harder: expert level is no merit in itself.
            + 0.2 * min(row.get("tinkering_index") or 1, 3)
            - 0.3 * min(age_days, 10)
        )
        candidates.append((score, row, reason))

    picks: list[tuple[dict[str, Any], PickReason | None]] = []
    feeds: set[str] = set()
    categories: Counter[str] = Counter()
    ranked = sorted(candidates, key=lambda item: item[0], reverse=True)
    for _, row, reason in ranked:
        category = row["feeds"]["category"]
        if (
            row["feed_id"] in feeds
            or categories[category] >= MAX_PER_CATEGORY
            or story[row["id"]] in blocked
        ):
            continue
        picks.append((row, reason))
        blocked.add(story[row["id"]])
        feeds.add(row["feed_id"])
        categories[category] += 1
        if watch_ids is not None:
            break
        if len(picks) == MAX_PICKS:
            break
    # Leave space for one well-sourced discovery outside the familiar topics,
    # but never displace a watched release or force a weak suggestion.
    if discovery.memories or signals or saved or stack or skills:
        for _, row, reason in ranked:
            category = row["feeds"]["category"]
            if (
                reason is not None
                or saved[category]
                or signals[category]
                or not (current_guide(row.get("reading_guide")) or {}).get("verdict")
            ):
                continue
            if (row, reason) in picks:
                picks[picks.index((row, reason))] = (row, PickReason(kind="explore"))
                break
            if (
                len(picks) == MAX_PICKS
                and row["feed_id"] not in feeds
                and not categories[category]
                and story[row["id"]] not in blocked
                and not (picks[-1][1] and picks[-1][1].kind in ("watch", "open_source"))
            ):
                picks[-1] = (row, PickReason(kind="explore"))
                break
    if for_digest:
        # A concurrent watcher can choose another source for the same story.
        # Only the winner is recorded, not every URL in the cluster.
        picks = [
            (
                {
                    **row,
                    "related_ids": [aid for aid, key in story.items() if key == story[row["id"]]],
                },
                reason,
            )
            for row, reason in picks
        ]
    return picks


def subscribed_rows(
    client: Any,
    user_id: str,
    now: datetime,
    days: int,
    *,
    for_digest: bool,
    min_depth: int,
    digest_ids: list[str] | None = None,
    watches: list[Memory] | None = None,
) -> list[dict[str, Any]]:
    """Keep all discovery channels within this account's sources and depth."""
    subscriptions = client.table("user_subscriptions").select("feed_id").eq("user_id", user_id)
    if for_digest:
        subscriptions = subscriptions.eq("notification_enabled", True)
    feed_ids = [row["feed_id"] for row in subscriptions.execute().data]
    if not feed_ids:
        return []

    def base(columns: str) -> Any:
        return (
            client.table("articles")
            .select(columns)
            .in_("feed_id", feed_ids)
            .gte("tinkering_index", min_depth)
        )

    since = (now - timedelta(days=days)).isoformat()
    if watches is not None:
        # Page through small title records within this user's sources. A busy
        # unrelated feed must not push a deferred watch out of a global top-N.
        if not watches:
            return []
        results: list[dict[str, Any]] = []
        offset = 0
        while True:
            page = (
                base("id,title")
                .gte("published_at", since)
                .lte("published_at", now.isoformat())
                .order("published_at", desc=True)
                .order("id")
                .range(offset, offset + 499)
                .execute()
            ).data
            wanted = [row["id"] for row in page if any(matches(w, row, "") for w in watches)]
            for pos in range(0, len(wanted), 100):
                results.extend(base(_COLUMNS).in_("id", wanted[pos : pos + 100]).execute().data)
            if len(page) < 500:
                return results
            offset += len(page)
    query = base(_COLUMNS)
    if digest_ids is not None:
        delivered = (
            client.table("dm_sent_articles")
            .select("article_id")
            .eq("user_id", user_id)
            .in_("article_id", digest_ids)
            .in_("notification_type", ["daily", "weekly", "monthly", "watch", "manual"])
        )
        ids = [row["article_id"] for row in delivered.execute().data]
        if not ids:
            return []
        query = query.in_("id", ids)
    else:
        query = query.gte("published_at", since).lte("published_at", now.isoformat())
    return query.order("published_at", desc=True).limit(300).execute().data


def get_today_picks(
    client: Any,
    user_id: str,
    windows: tuple[int, ...] = WINDOWS,
    for_digest: bool = False,
    min_depth: int = 1,
    seen: Collection[str] = (),
    watch_ids: Collection[str] | None = None,
    digest_ids: list[str] | None = None,
    watch_only: bool = False,
    stage: StageFocus | None = None,
) -> TodayPicks:
    """`for_digest` leaves out muted sources and articles already sent by direct message.

    `seen` are articles this page showed on an earlier day; they only fill up empty places.
    """

    def mine(table: str, columns: str) -> Any:
        return client.table(table).select(columns).eq("user_id", user_id)

    now = _now()
    discovery = recall(client, user_id, now) if watch_only else None
    watches = (
        [m for m in discovery.memories if m.kind in ("watch", "open_source")] if discovery else None
    )
    rows = subscribed_rows(
        client,
        user_id,
        now,
        windows[-1],
        for_digest=for_digest,
        min_depth=min_depth,
        digest_ids=digest_ids,
        watches=watches,
    )
    if not rows:
        return TodayPicks(articles=[], total=0, days=0 if digest_ids is not None else windows[0])
    listed = mine("reading_list", "article_id, status, articles(feeds(category))").execute().data
    status = {row["article_id"]: row["status"] for row in listed}
    if digest_ids is not None:
        # Permalinks reflect a delivery even if preferences or reading state have changed.
        by_id = {row["id"]: row for row in rows}
        ordered: list[tuple[dict[str, Any], PickReason | None]] = [
            (by_id[aid], None) for aid in dict.fromkeys(digest_ids) if aid in by_id
        ]
        return _response(ordered, status, len(ordered), 0)

    if watch_only and watch_ids is None:
        watch_ids = {row["id"] for row in rows}
    discovery = discovery or recall(client, user_id, now)
    done = {article_id for article_id, state in status.items() if state in ("Read", "Archived")}
    done.update(
        str(item.article_id) for item in discovery.feedback if for_digest or item.reaction != "more"
    )
    if for_digest:
        done |= recent_deliveries(client, user_id, now - timedelta(days=windows[-1] + 1), rows)
    saved = Counter(
        category
        for row in listed
        if row.get("status") != "Archived"
        and (category := ((row.get("articles") or {}).get("feeds") or {}).get("category"))
    )
    if stage:
        skills = stage.skills
    else:
        goals = mine("learning_goals", "target_skill").eq("status", "active").execute().data
        skills = [goal["target_skill"] for goal in goals if goal["target_skill"]]
    stack = [split_version(item)[0] for item in get_items(client, user_id)]

    recent: list[dict[str, Any]] = []
    picks: list[tuple[dict[str, Any], PickReason | None]] = []

    def rank(batch: list[dict[str, Any]], excluded: Collection[str]):
        return choose(
            batch,
            stack,
            skills,
            saved,
            now,
            discovery,
            done=excluded,
            for_digest=for_digest,
            watch_ids=watch_ids,
            stage=stage,
        )

    days = windows[0]
    for days in windows:
        recent = [row for row in rows if _published(row) >= now - timedelta(days=days)]
        excluded = done.union(seen)
        picks = rank(recent, excluded)
        available = sum(row["id"] not in excluded for row in recent)
        if len(picks) >= MIN_PICKS and available >= MIN_TO_CHOOSE_FROM:
            break
    if seen and len(picks) < MIN_PICKS:
        picks = rank(recent, done)
    return _response(picks, status, len(recent), days, discovery.learning_enabled)


def _response(
    picks: list[tuple[dict[str, Any], PickReason | None]],
    status: dict[str, str],
    total: int,
    days: int,
    learning_enabled: bool = True,
) -> TodayPicks:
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
        total=total,
        days=days,
        learning_enabled=learning_enabled,
    )
