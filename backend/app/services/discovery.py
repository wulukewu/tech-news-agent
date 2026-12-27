"""Private, editable instructions and reversible article signals for discovery."""

import re
import unicodedata
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Kind = Literal["topic", "interest", "background", "focus", "watch", "open_source", "avoid"]
Origin = Literal["web", "chat", "import"]
Reaction = Literal["more", "less", "skip"]
FOCUS_DAYS = 30
FEEDBACK_DAYS = 60
MAX_MEMORIES = 64
TOPICS = {
    "ai": "AI 與機器學習",
    "web": "網頁前端",
    "code": "程式語言",
    "cloud": "雲端與維運",
    "systems": "系統設計",
    "security": "資訊安全",
    "tools": "開發工具與官方更新",
    "industry": "產業與工程文化",
}
TOPICS_EN = {
    "ai": "AI and machine learning",
    "web": "Web frontend",
    "code": "Programming languages",
    "cloud": "Cloud and operations",
    "systems": "System design",
    "security": "Security",
    "tools": "Developer tools and official updates",
    "industry": "Industry and engineering culture",
}


class Instruction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Kind
    term: str = Field(min_length=1, max_length=80)

    @field_validator("term", mode="before")
    @classmethod
    def normalize(cls, term: Any) -> Any:
        if not isinstance(term, str):
            return term
        term = " ".join(unicodedata.normalize("NFKC", term).split())
        if not re.search(r"[^\W_]", term) or re.search(r"[<>@\x00-\x1f]|://", term):
            raise ValueError("Use a topic or technology name")
        return term

    @model_validator(mode="after")
    def check_topic(self) -> "Instruction":
        if self.kind == "topic" and self.term not in TOPICS:
            raise ValueError("Unknown topic")
        return self

    @property
    def key(self) -> str:
        # A correction replaces an earlier instruction about the same thing.
        return ("topic:" if self.kind == "topic" else "term:") + self.term.casefold()


class Memory(Instruction):
    id: UUID
    origin: Origin
    expires_at: datetime | None = None
    updated_at: datetime | None = None


class Feedback(BaseModel):
    article_id: UUID
    title: str
    category: str
    reaction: Reaction


class Discovery(BaseModel):
    memories: list[Memory] = Field(default_factory=list)
    feedback: list[Feedback] = Field(default_factory=list)
    learning_enabled: bool = True

    @property
    def signals(self) -> Counter[str]:
        """Recompute from distinct articles so undoing feedback undoes its effect."""
        weights: Counter[str] = Counter()
        if self.learning_enabled:
            for item in self.feedback:
                if item.category and item.reaction != "skip":
                    weights[item.category] += 1 if item.reaction == "more" else -1
        return weights


class MemoryLimit(ValueError):
    pass


def memories(client: Any, user_id: str, now: datetime) -> list[Memory]:
    rows = (
        client.table("discovery_memories")
        .select("id, kind, term, origin, expires_at, updated_at")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .execute()
    ).data
    return [
        item
        for row in rows
        if (item := Memory.model_validate(row)).expires_at is None or item.expires_at > now
    ]


def learning_enabled(client: Any, user_id: str) -> bool:
    prefs = (
        client.table("preference_model").select("learning_enabled").eq("user_id", user_id).execute()
    ).data
    return not prefs or prefs[0].get("learning_enabled", True)


def recall(client: Any, user_id: str, now: datetime) -> Discovery:
    rows = (
        client.table("discovery_feedback")
        .select("article_id, reaction, articles(title, feeds(category))")
        .eq("user_id", user_id)
        .gte("updated_at", (now - timedelta(days=FEEDBACK_DAYS)).isoformat())
        .order("updated_at", desc=True)
        .limit(200)
        .execute()
    ).data
    return Discovery(
        memories=memories(client, user_id, now),
        learning_enabled=learning_enabled(client, user_id),
        feedback=[
            Feedback(
                article_id=row["article_id"],
                reaction=row["reaction"],
                title=article["title"],
                category=(article.get("feeds") or {}).get("category") or "",
            )
            for row in rows
            if (article := row.get("articles"))
        ],
    )


def remember(client: Any, user_id: str, items: list[Instruction], origin: Origin) -> list[Memory]:
    now = datetime.now(UTC)
    changes = {item.key: item for item in items}
    existing = {item.key for item in memories(client, user_id, now)}
    if len(existing | changes.keys()) > MAX_MEMORIES:
        raise MemoryLimit
    rows = [
        {
            "user_id": user_id,
            "key": key,
            **item.model_dump(),
            "origin": origin,
            "updated_at": now.isoformat(),
            "expires_at": (
                (now + timedelta(days=FOCUS_DAYS)).isoformat() if item.kind == "focus" else None
            ),
        }
        for key, item in changes.items()
    ]
    # A single statement, including for a pasted list of topics.
    client.table("discovery_memories").upsert(rows, on_conflict="user_id,key").execute()
    return memories(client, user_id, now)


def forget(client: Any, user_id: str, memory_id: UUID) -> None:
    client.table("discovery_memories").delete().eq("user_id", user_id).eq(
        "id", str(memory_id)
    ).execute()


class LearningPaused(ValueError):
    pass


def react(client: Any, user_id: str, article_id: UUID, reaction: Reaction | None) -> bool:
    """Only accept article IDs from the caller's own sources. Never trust client labels."""
    table = client.table("discovery_feedback")
    if reaction is None:
        table.delete().eq("user_id", user_id).eq("article_id", str(article_id)).execute()
        return True
    sources = (
        client.table("user_subscriptions").select("feed_id").eq("user_id", user_id).execute()
    ).data
    if not sources:
        return False
    allowed = (
        client.table("articles")
        .select("id")
        .eq("id", str(article_id))
        .in_("feed_id", [s["feed_id"] for s in sources])
        .execute()
    ).data
    if not allowed:
        return False
    if reaction != "skip" and not learning_enabled(client, user_id):
        raise LearningPaused
    table.upsert(
        {
            "user_id": user_id,
            "article_id": str(article_id),
            "reaction": reaction,
            "updated_at": datetime.now(UTC).isoformat(),
        },
        on_conflict="user_id,article_id",
    ).execute()
    return True
