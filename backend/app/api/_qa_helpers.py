"""
Intelligent Q&A Agent REST API Endpoints

This module provides FastAPI endpoints for the intelligent Q&A system,
supporting single queries, multi-turn conversations, and conversation management.

Conversation persistence uses the existing Supabase client (same as the rest of
the app) rather than the asyncpg pool, which requires a separate direct PostgreSQL
connection that may not be available in all deployment environments.

Requirements: 1.1, 4.1, 4.4, 6.4, 10.3
"""

import json
import logging
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Dict, List, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.schemas.article import trusted_summary
from app.services.supabase_service import SupabaseService

if TYPE_CHECKING:
    from app.qa_agent.action_registry import PreviousAnswer

logger = logging.getLogger(__name__)
router = APIRouter()

# Module-level limiter — must match the one registered on app.state.limiter in main.py
limiter = Limiter(key_func=get_remote_address)

# Conversation expiry
_CONVERSATION_EXPIRY_DAYS = 7
# Max turns kept in context (Requirement 4.4)
_MAX_TURNS = 10


# ============================================================================
# Request / Response Schemas
# ============================================================================


class QueryRequest(BaseModel):
    """Request body for single Q&A query. Requirements: 1.1"""

    query: str = Field(..., min_length=1, max_length=2000, description="Natural language query")
    conversation_id: Optional[str] = Field(
        None,
        max_length=64,
        description="Optional conversation ID (UUID) to continue an existing conversation",
    )

    @field_validator("query")
    @classmethod
    def _reject_whitespace_only(cls, v: str) -> str:
        # Audit fix (2026-12-02): "   " passed min_length and produced empty intent.
        if not v.strip():
            raise ValueError("query must contain non-whitespace characters")
        return v

    @field_validator("conversation_id")
    @classmethod
    def _require_uuid_shape(cls, v: Optional[str]) -> Optional[str]:
        # Audit fix (2026-12-02): free-form strings were accepted and could hit
        # arbitrary rows; every conversation id in this system is a UUID.
        if v is None:
            return v
        try:
            return str(UUID(v))
        except (ValueError, AttributeError) as exc:
            raise ValueError(f"conversation_id must be a UUID string: {v!r}") from exc


_ARTICLE_ID = Field(None, description="Article the question is about, when asked from its page")


class CreateConversationRequest(BaseModel):
    """Request body for creating a new conversation. Requirements: 4.1"""

    initial_query: Optional[str] = Field(
        None,
        min_length=1,
        max_length=2000,
        description="Optional initial query to process when creating the conversation",
    )
    article_id: Optional[UUID] = _ARTICLE_ID


class ContinueConversationRequest(BaseModel):
    """Request body for continuing an existing conversation. Requirements: 4.1, 4.2, 4.3"""

    query: str = Field(
        ..., min_length=1, max_length=2000, description="Follow-up query for the conversation"
    )
    article_id: Optional[UUID] = _ARTICLE_ID


class ArticleSummaryResponse(BaseModel):
    """Serializable article summary for API responses."""

    article_id: str
    title: str
    summary: str
    url: str
    relevance_score: float
    reading_time: int
    key_insights: List[str]
    published_at: Optional[datetime]
    category: str


class QAQueryResponse(BaseModel):
    """
    Response for Q&A query endpoints.
    Requirements: 3.1, 3.2, 3.3, 3.4, 3.5
    """

    query: str = Field(..., description="Original user query")
    articles: List[ArticleSummaryResponse] = Field(default_factory=list)
    insights: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)
    conversation_id: str = Field(..., description="Associated conversation ID")
    response_time: float = Field(..., description="Response generation time in seconds")
    intent: str = Field(
        default="question", description="Detected intent: question | preference | other"
    )
    # Grounded-answer extension (feat: citation answer). Both optional so the
    # wire contract stays backward compatible for older frontends.
    answer: Optional[str] = Field(
        default=None,
        description=(
            "Synthesized grounded answer with [n] citations; [n] maps to "
            "articles[n-1]. None for non-search actions or when synthesis "
            "was unavailable."
        ),
    )
    search_mode: Optional[str] = Field(
        default=None,
        description="Search backend that produced articles: 'vector' | 'keyword'; None when no search ran",
    )


class ConversationTurnResponse(BaseModel):
    """Serializable conversation turn for API responses."""

    turn_number: int
    query: str
    timestamp: datetime


class ConversationHistoryResponse(BaseModel):
    """
    Response for conversation history endpoint.
    Requirements: 4.1, 4.4
    """

    conversation_id: str
    user_id: str
    turns: List[ConversationTurnResponse] = Field(default_factory=list)
    current_topic: Optional[str] = None
    created_at: datetime
    last_updated: datetime


class CreateConversationResponse(BaseModel):
    """Response for conversation creation endpoint."""

    conversation_id: str
    query_result: Optional[QAQueryResponse] = None


# ============================================================================
# Supabase-backed conversation helpers
# ============================================================================


def _detect_intent(text: str) -> str:
    """Detect user intent: 'question', 'preference', or 'other'."""
    import re

    if re.search(
        r"[?？]|什麼|怎麼|如何|有沒有|推薦|介紹|解釋|告訴我|幫我找"
        r"|最近.*文章|有什麼.*關於|關於.*文章|哪些.*文章|找.*文章"
        r"|最新|新聞|資訊|教學|文章|新的|有哪些|哪裡|為什麼|誰|何時",
        text,
        re.IGNORECASE,
    ):
        return "question"
    if re.search(r"我喜歡|我不喜歡|我想看|我偏好|我對.*感興趣|不想看|希望多|希望少", text, re.IGNORECASE):
        return "preference"
    return "other"


async def _store_preference(user_id: str, content: str) -> bool:
    """Store a preference statement in dm_conversations for learning."""
    from app.services.discovery import learning_enabled

    supabase = _get_supabase()
    if not learning_enabled(supabase.client, user_id):
        return False
    supabase.client.table("dm_conversations").insert(
        {"user_id": user_id, "content": content}
    ).execute()
    return True


class ArticleSearchOutcome:
    """Articles returned by one search plus which backend produced them.

    `mode` distinguishes real vector search from the keyword fallback so the
    degraded path stays visible in API responses instead of masquerading as
    semantic results.
    """

    __slots__ = ("articles", "mode", "outside_subscriptions")

    def __init__(
        self,
        articles: List[ArticleSummaryResponse],
        mode: str,
        outside_subscriptions: bool = False,
    ):
        self.articles = articles
        # 'vector' | 'keyword' | 'recent' | 'title' | 'previous' | 'subject'
        self.mode = mode
        self.outside_subscriptions = outside_subscriptions


def _to_article(row: Dict[str, Any], relevance: float = 0.0) -> ArticleSummaryResponse:
    summary = (
        trusted_summary(row.get("ai_summary"), row.get("published_at"), row.get("reading_guide"))
        or ""
    )
    return ArticleSummaryResponse(
        article_id=str(row["id"]),
        title=row.get("title") or "",
        summary=summary[:400],
        url=row.get("url") or "",
        # Only vector search has a real score; 0.0 hides the badge in the UI.
        relevance_score=round(relevance, 3),
        reading_time=max(2, len(summary) // 200),
        key_insights=[],
        published_at=row.get("published_at"),
        category=row.get("category") or (row.get("feeds") or {}).get("category") or "",
    )


def _subscribed_feed_ids(client: Any, user_id: str) -> List[str]:
    rows = client.table("user_subscriptions").select("feed_id").eq("user_id", user_id).execute()
    return [row["feed_id"] for row in rows.data or []]


async def _find_article(column: str, value: str) -> Optional[ArticleSummaryResponse]:
    """One article by "id" or "title"."""
    try:
        rows = (
            _get_supabase()
            .client.table("articles")
            .select("id, title, url, ai_summary, reading_guide, published_at, category")
            .eq(column, value)
            .limit(1)
            .execute()
        ).data
        return _to_article(rows[0]) if rows else None
    except Exception as e:
        logger.warning("Article lookup failed: %s", e)
        return None


async def _articles_by_id(ids: List[str]) -> List[ArticleSummaryResponse]:
    """These articles, in the order asked for."""
    rows = (
        _get_supabase()
        .client.table("articles")
        .select("id, title, url, ai_summary, reading_guide, published_at, category")
        .in_("id", ids)
        .execute()
    ).data
    by_id = {row["id"]: row for row in rows}
    return [_to_article(by_id[i]) for i in ids if i in by_id]


async def _recent_subscribed_articles(
    user_id: str, limit: int = 12, per_feed: int = 3
) -> List[ArticleSummaryResponse]:
    """The newest articles of the user's feeds, without one busy feed taking over."""
    try:
        client = _get_supabase().client
        feed_ids = _subscribed_feed_ids(client, user_id)
        if not feed_ids:
            return []
        rows = (
            client.table("articles")
            .select("id, title, url, ai_summary, reading_guide, published_at, category, feed_id")
            .in_("feed_id", feed_ids)
            .not_.is_("ai_summary", "null")
            .order("published_at", desc=True)
            .limit(limit * 25)
            .execute()
        ).data or []
    except Exception as e:
        logger.warning("Failed to load recent subscribed articles: %s", e)
        return []
    taken: Dict[str, int] = {}
    picked = []
    for row in rows:
        taken[row["feed_id"]] = taken.get(row["feed_id"], 0) + 1
        if taken[row["feed_id"]] <= per_feed:
            picked.append(_to_article(row))
    return picked[:limit]


_RESULTS = 5
# Wide enough that filtering by subscription still leaves something.
_CANDIDATES = 60
_STOP_WORDS = {
    "最近",
    "有什麼",
    "有沒有",
    "文章",
    "介紹",
    "告訴",
    "幫我",
    "什麼",
    "怎麼",
    "如何",
    "推薦",
}


async def _search_articles_by_query(
    query: str, user_id: Optional[str] = None
) -> ArticleSearchOutcome:
    """Shared article search for web chat, Discord DMs and /ask.

    Semantic search, or keyword search when no embedding is available. With a
    user, their subscribed feeds come first; other feeds are only used when
    those have nothing, and the outcome says so.
    """
    from app.services.supabase_service import SupabaseService as _SS
    from app.services.voyage_embedding import embed_text

    client = _SS().client
    feed_ids: List[str] = []
    if user_id:
        try:
            feed_ids = _subscribed_feed_ids(client, user_id)
        except Exception as e:
            logger.warning("Could not load subscriptions; searching every feed: %s", e)

    query_embedding = await embed_text(query)
    if query_embedding:
        try:
            rows = (
                client.rpc(
                    "match_articles",
                    {
                        "query_embedding": query_embedding,
                        "match_count": _CANDIDATES if feed_ids else _RESULTS,
                        "match_threshold": 0.3,
                    },
                ).execute()
            ).data
            if rows:
                own = _only_from(client, rows, feed_ids) if feed_ids else rows
                best = _with_guides(client, (own or rows)[:_RESULTS])
                return ArticleSearchOutcome(
                    [_to_article(row, float(row.get("similarity", 0))) for row in best],
                    mode="vector",
                    outside_subscriptions=not own,
                )
        except Exception as e:
            logger.warning("Vector search failed, falling back to keyword: %s", e)

    return _keyword_search(client, query, feed_ids)


def _with_guides(client: Any, rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The search function does not return the guide, which says if a summary can be trusted."""
    found = (
        client.table("articles")
        .select("id, reading_guide")
        .in_("id", [str(row["id"]) for row in rows])
        .execute()
    )
    guides = {row["id"]: row.get("reading_guide") for row in found.data or []}
    return [{**row, "reading_guide": guides.get(row["id"])} for row in rows]


def _only_from(client: Any, rows: List[Dict[str, Any]], feed_ids: List[str]) -> List[Dict]:
    found = (
        client.table("articles")
        .select("id, feed_id")
        .in_("id", [str(row["id"]) for row in rows])
        .execute()
    )
    wanted = set(feed_ids)
    keep = {row["id"] for row in found.data or [] if row["feed_id"] in wanted}
    return [row for row in rows if row["id"] in keep]


def _keyword_search(client: Any, query: str, feed_ids: List[str]) -> ArticleSearchOutcome:
    import re

    keywords = re.findall(r"[A-Za-z][A-Za-z0-9+#.-]*|[\u4e00-\u9fff]{2,}", query)
    keywords = [k for k in keywords if k.lower() not in _STOP_WORDS and len(k) > 1][:3]
    if not keywords:
        return ArticleSearchOutcome([], mode="keyword")

    filters = ",".join(f"title.ilike.%{kw}%,ai_summary.ilike.%{kw}%" for kw in keywords)
    patterns = [re.compile(rf"\b{re.escape(kw)}\b", re.IGNORECASE) for kw in keywords]

    def score(row: Dict[str, Any]) -> int:
        # Whole words, title first: "%rust%" also matches every "trust".
        title, summary = row.get("title") or "", row.get("ai_summary") or ""
        return sum(2 * bool(p.search(title)) + bool(p.search(summary)) for p in patterns)

    try:
        rows = (
            client.table("articles")
            .select(
                "id, title, url, ai_summary, reading_guide, published_at, category, feed_id, feeds(category)"
            )
            .or_(filters)
            .order("published_at", desc=True)
            .limit(_CANDIDATES)
            .execute()
        ).data or []
    except Exception as e:
        logger.warning("Article search failed: %s", e)
        return ArticleSearchOutcome([], mode="keyword")

    own = [row for row in rows if row["feed_id"] in set(feed_ids)] if feed_ids else rows
    # Newest first already, and sorting is stable.
    best = sorted(own or rows, key=score, reverse=True)[:_RESULTS]
    return ArticleSearchOutcome(
        [_to_article(row) for row in best],
        mode="keyword",
        outside_subscriptions=bool(rows) and not own,
    )


async def _get_article_index_stats() -> Optional[Dict[str, Any]]:
    """Summarize article-index coverage: total count + earliest/latest dates.

    Used by empty-result copy so users learn what the index actually covers
    instead of just being told to retry. Returns None when Supabase errors.
    """
    import re

    try:
        supabase = _get_supabase()
        table = supabase.client.table("articles")

        earliest_resp = (
            table.select("published_at", count="exact")
            .order("published_at", desc=False)
            .limit(1)
            .execute()
        )
        latest_resp = (
            table.select("published_at", count="exact")
            .order("published_at", desc=True)
            .limit(1)
            .execute()
        )

        def _day(value: Any) -> Optional[str]:
            match = re.match(r"(\d{4}-\d{2}-\d{2})", str(value)) if value else None
            return match.group(1) if match else None

        total = getattr(earliest_resp, "count", None)
        earliest = _day(earliest_resp.data[0].get("published_at")) if earliest_resp.data else None
        latest = _day(latest_resp.data[0].get("published_at")) if latest_resp.data else None
        if not total:
            return None
        return {"total": int(total), "earliest": earliest, "latest": latest}
    except Exception as e:
        logger.warning("Failed to fetch article index stats: %s", e)
        return None


def _get_supabase() -> SupabaseService:
    """Return a SupabaseService instance (validates=False to avoid blocking)."""
    return SupabaseService(validate_connection=False)


async def _create_conversation_in_db(
    user_id: str, title: Optional[str] = None, platform: str = "web"
) -> str:
    """
    Create a new conversation row in Supabase and return its ID.
    Uses fallback approach if conversations table doesn't exist.
    """
    conversation_id = str(uuid4())

    try:
        # Try to use the conversations table
        supabase = _get_supabase()
        now = datetime.utcnow().isoformat()
        expires_at = (datetime.utcnow() + timedelta(days=_CONVERSATION_EXPIRY_DAYS)).isoformat()

        initial_context: Dict[str, Any] = {
            "conversation_id": conversation_id,
            "user_id": user_id,
            "turns": [],
            "current_topic": None,
            "created_at": now,
            "last_updated": now,
        }

        row: Dict[str, Any] = {
            "id": conversation_id,
            "user_id": user_id,
            "context": initial_context,
            "created_at": now,
            "last_updated": now,
            "expires_at": expires_at,
            "platform": platform,
            "tags": [],
            "is_archived": False,
            "is_favorite": False,
            "message_count": 0,
            "last_message_at": now,
            "metadata": {},
        }
        if title:
            row["title"] = title

        result = supabase.client.table("conversations").insert(row).execute()

        logger.info(f"Successfully created conversation {conversation_id} in database")
        return conversation_id

    except Exception as e:
        # If conversations table doesn't exist or other DB error, just return the ID
        logger.warning(f"Failed to create conversation in database, using fallback: {e}")
        logger.info(f"Generated fallback conversation ID: {conversation_id}")
        return conversation_id


def _make_json_safe(obj: Any) -> Any:
    """Recursively convert UUID, datetime, HttpUrl etc to JSON serializable formats."""
    import uuid
    from datetime import datetime

    from pydantic import BaseModel

    if isinstance(obj, BaseModel):
        return obj.model_dump(mode="json")
    if isinstance(obj, dict):
        return {k: _make_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_make_json_safe(x) for x in obj]
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, uuid.UUID):
        return str(obj)
    if hasattr(obj, "dict") and callable(getattr(obj, "dict")):
        try:
            return _make_json_safe(obj.dict())
        except Exception:
            pass
    # Check for Pydantic HttpUrl / Url types
    if hasattr(obj, "host") or type(obj).__name__ in ("HttpUrl", "Url", "UrlConstraints"):
        return str(obj)
    return obj


async def _save_messages_to_db(
    conversation_id: str,
    user_query: str,
    qa_response: Optional["QAQueryResponse"],
    platform: str = "web",
    skip_user_message: bool = False,
) -> None:
    """
    Save the user query and assistant response as rows in conversation_messages.
    Also updates the conversation title (from query) and timestamps.
    """
    try:
        from datetime import timedelta

        supabase = _get_supabase()
        now = datetime.utcnow()
        user_ts = now.isoformat()
        assistant_ts = (now + timedelta(milliseconds=1)).isoformat()

        messages_to_insert = []
        if not skip_user_message:
            messages_to_insert.append(
                {
                    "conversation_id": conversation_id,
                    "role": "user",
                    "content": user_query,
                    "platform": platform,
                    "metadata": {},
                    "created_at": user_ts,
                }
            )

        if qa_response is not None:
            assistant_content = _qa_response_to_text(qa_response)

            # Construct raw metadata dict safely
            raw_metadata = {
                "articles": [
                    a.model_dump()
                    if hasattr(a, "model_dump")
                    else a.dict()
                    if hasattr(a, "dict")
                    else a
                    for a in qa_response.articles
                ],
                "insights": qa_response.insights,
                "recommendations": qa_response.recommendations,
                "response_time": qa_response.response_time,
                "intent": qa_response.intent,
                # Grounded-answer extension (may be None on older records).
                "answer": getattr(qa_response, "answer", None),
                "search_mode": getattr(qa_response, "search_mode", None),
            }

            messages_to_insert.append(
                {
                    "conversation_id": conversation_id,
                    "role": "assistant",
                    "content": assistant_content,
                    "platform": platform,
                    "metadata": _make_json_safe(raw_metadata),
                    "created_at": assistant_ts,
                }
            )

        if messages_to_insert:
            supabase.client.table("conversation_messages").insert(messages_to_insert).execute()

        # Update conversation title. message_count is maintained by the
        # trg_conversation_stats_insert trigger; adding it here counts twice.
        existing = (
            supabase.client.table("conversations")
            .select("title")
            .eq("id", conversation_id)
            .execute()
        )
        if existing.data:
            current_title = existing.data[0].get("title")
            updates: Dict[str, Any] = {
                "last_message_at": assistant_ts,
                "last_updated": assistant_ts,
            }
            if not current_title:
                updates["title"] = user_query[:100]
            supabase.client.table("conversations").update(updates).eq(
                "id", conversation_id
            ).execute()

    except Exception as e:
        logger.warning(f"Failed to save messages to conversation_messages: {e}")


async def _process_query_with_intent(
    user_id: str,
    query: str,
    conversation_id: str,
    platform: str = "web",
    article_id: Optional[str] = None,
) -> "QAQueryResponse":
    """
    Intelligently dispatch and process user query using QAAgentDispatcher.
    """
    import time

    from app.qa_agent.agent_dispatcher import QAAgentDispatcher
    from app.qa_agent.query_routing import about_own_stack, needs_dispatcher
    from app.services.discovery_chat import discovery_reply

    start_time = time.time()
    supabase = _get_supabase()

    if article_id is None and platform in ("web", "discord"):
        reply = await discovery_reply(supabase.client, str(user_id), query)
        if reply:
            intent, message = reply
            return QAQueryResponse(
                query=query,
                articles=[],
                insights=[message],
                recommendations=[],
                conversation_id=conversation_id,
                response_time=round(time.time() - start_time, 2),
                intent=intent,
            )

    # 1. Fetch user's discord_id to fetch active subscriptions
    discord_id = ""
    try:
        user_row = await supabase.get_user_by_id(user_id)
        if user_row:
            discord_id = user_row.get("discord_id") or ""
    except Exception as e:
        logger.warning(f"Failed to fetch discord_id for user {user_id}: {e}")

    # 2. Fetch conversation history turns — only if this conversation belongs
    #    to the requesting user (audit fix 2026-12-02: previously any
    #    conversation_id leaked every message of that thread into context).
    history_turns = []
    previous = None
    try:
        conv_row = await _get_conversation_from_db(conversation_id, user_id)
        if conv_row is None:
            logger.info(
                f"Conversation {conversation_id} missing/not owned/expired for user "
                f"{user_id}; continuing without prior history."
            )
        else:
            # Audit fix (2026-12-02): descend + reverse picks the LATEST turns.
            # The old asc+limit(10) silently returned the FIRST ten messages,
            # so newer context never reached the dispatcher.
            msg_resp: Any = (
                supabase.client.table("conversation_messages")
                .select("role, content, platform, metadata")
                .eq("conversation_id", conversation_id)
                .order("created_at", desc=True)
                .limit(10)
                .execute()
            )
            if msg_resp.data:
                if article_id is None:
                    previous = _previous_answer(msg_resp.data)
                for msg in reversed(msg_resp.data):
                    history_turns.append(
                        {
                            "is_user": msg.get("role") == "user",
                            "content": msg.get("content") or "",
                            "platform": msg.get("platform") or "web",
                        }
                    )
    except Exception as e:
        logger.warning(f"Failed to fetch conversation history for {conversation_id}: {e}")

    # 3. Only ask the dispatcher when the message may be more than a question
    if article_id is None and needs_dispatcher(query) and not about_own_stack(query):
        dispatch_result = await QAAgentDispatcher(supabase_service=supabase).dispatch(
            user_id=user_id,
            discord_id=discord_id,
            query=query,
            history_turns=history_turns,
            platform=platform,
        )
    else:
        dispatch_result = {"action": "search", "search_query": query}

    # 4. Execute the routed action via the typed registry (single source of
    # truth for prompt catalog, validation contract and side effects).
    from app.qa_agent.action_registry import ActionContext, execute_action

    ctx = ActionContext(
        supabase=supabase,
        user_id=user_id,
        discord_id=discord_id,
        query=query,
        conversation_id=conversation_id,
        decision=dispatch_result,
        started_at=start_time,
        previous=previous,
        article_id=article_id,
    )
    try:
        result = await execute_action(ctx)
    except Exception as e:  # noqa: BLE001 - registry must never 500 an endpoint
        logger.exception(f"Action execution failed outright; returning chat fallback: {e}")
        from app.qa_agent.action_registry import DEFAULT_CHAT_INSIGHTS

        return QAQueryResponse(
            query=query,
            articles=[],
            insights=list(DEFAULT_CHAT_INSIGHTS),
            recommendations=[],
            conversation_id=conversation_id,
            response_time=round(time.time() - start_time, 2),
            intent="other",
        )

    # Response assembled once from the ActionResult.
    return QAQueryResponse(
        query=query,
        articles=result.articles,
        insights=result.insights,
        recommendations=result.recommendations,
        conversation_id=conversation_id,
        response_time=round(time.time() - start_time, 2),
        intent=result.intent,
        answer=getattr(result, "answer", None),
        search_mode=getattr(result, "search_mode", None),
    )


def _previous_answer(newest_first: List[Dict[str, Any]]) -> Optional["PreviousAnswer"]:
    """The latest answer that listed articles, with the question it answered."""
    from app.qa_agent.action_registry import PreviousAnswer

    for index, message in enumerate(newest_first):
        metadata = message.get("metadata") or {}
        if message.get("role") != "assistant" or not metadata.get("articles"):
            continue
        try:
            articles = [ArticleSummaryResponse(**article) for article in metadata["articles"]]
        except Exception as e:  # stored by an older version
            logger.warning("Could not read the articles of an earlier answer: %s", e)
            return None
        asked = next((m for m in newest_first[index + 1 :] if m.get("role") == "user"), {})
        answer = metadata.get("answer") or "\n".join(metadata.get("insights") or [])
        return PreviousAnswer(
            asked.get("content") or "", answer, articles, metadata.get("search_mode")
        )
    return None


def _qa_response_to_text(qa_response: "QAQueryResponse") -> str:
    """Convert a QAQueryResponse to a plain-text assistant message for storage."""
    if not qa_response.articles and qa_response.insights:
        return " ".join(qa_response.insights)

    if qa_response.answer:
        return qa_response.answer

    parts = []
    if qa_response.articles:
        titles = [a.title for a in qa_response.articles[:3]]
        parts.append("相關文章：" + "、".join(titles))
    if qa_response.insights:
        parts.append("洞察：" + " ".join(qa_response.insights[:2]))
    if qa_response.recommendations:
        parts.append("延伸閱讀：" + "、".join(qa_response.recommendations[:3]))
    return "\n".join(parts) if parts else "（已處理您的查詢）"


async def _get_conversation_from_db(conversation_id: str, user_id: str) -> Optional[Dict[str, Any]]:
    """
    Fetch a conversation row from Supabase.

    Returns the context dict if found and owned by user_id, else None.
    """
    supabase = _get_supabase()
    result = (
        supabase.client.table("conversations")
        .select("id, user_id, context, created_at, last_updated, expires_at")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )

    if not result.data:
        return None

    row = result.data[0]

    return row


async def _append_turn_to_db(
    conversation_id: str,
    user_id: str,
    query: str,
    qa_response: Optional[QAQueryResponse],
) -> None:
    """
    Append a new turn to the conversation's context JSONB and update last_updated.
    Enforces the 10-turn limit (Requirement 4.4).
    """
    supabase = _get_supabase()

    # Fetch current context
    result = (
        supabase.client.table("conversations")
        .select("context")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )

    if not result.data:
        return

    context = result.data[0]["context"]
    if isinstance(context, str):
        context = json.loads(context)

    turns: List[Dict[str, Any]] = context.get("turns", [])

    # Build new turn
    new_turn = {
        "turn_number": len(turns) + 1,
        "query": query,
        "timestamp": datetime.utcnow().isoformat(),
    }
    turns.append(new_turn)

    # Enforce 10-turn limit
    if len(turns) > _MAX_TURNS:
        turns = turns[-_MAX_TURNS:]
        # Renumber
        for i, t in enumerate(turns):
            t["turn_number"] = i + 1

    context["turns"] = turns
    context["last_updated"] = datetime.utcnow().isoformat()

    supabase.client.table("conversations").update(
        {
            "context": context,
            "last_updated": datetime.utcnow().isoformat(),
        }
    ).eq("id", conversation_id).execute()


async def _delete_conversation_from_db(conversation_id: str, user_id: str) -> bool:
    """Delete a conversation row. Returns True if a row was deleted."""
    supabase = _get_supabase()
    result = (
        supabase.client.table("conversations")
        .delete()
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )
    return bool(result.data)


# ============================================================================
# Helper: convert StructuredResponse → QAQueryResponse
# ============================================================================


def _structured_response_to_schema(response: Any, conversation_id: str) -> QAQueryResponse:
    """Convert a StructuredResponse dataclass to a JSON-serializable QAQueryResponse."""
    articles = []
    for article in getattr(response, "articles", []):
        articles.append(
            ArticleSummaryResponse(
                article_id=str(article.article_id),
                title=article.title,
                summary=article.summary,
                url=str(article.url),
                relevance_score=article.relevance_score,
                reading_time=article.reading_time,
                key_insights=list(getattr(article, "key_insights", [])),
                published_at=getattr(article, "published_at", None),
                category=getattr(article, "category", ""),
            )
        )

    conv_id = str(response.conversation_id) if response.conversation_id else conversation_id

    return QAQueryResponse(
        query=response.query,
        articles=articles,
        insights=list(getattr(response, "insights", [])),
        recommendations=list(getattr(response, "recommendations", [])),
        conversation_id=conv_id,
        response_time=getattr(response, "response_time", 0.0),
    )


# ============================================================================
# Endpoints
# ============================================================================
