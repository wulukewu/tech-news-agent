"""Typed action registry — single source of truth for the QA agent tools.

Replaces (audit item, P1) the ~230-line if/elif executor that lived inline in
`app/api/_qa_helpers.py` and the hand-maintained action list inside the
dispatcher system prompt. One table now drives:

- the dispatcher prompt catalog        -> ActionSpec.prompt_block (verbatim)
- the validation contract              -> agent_dispatcher.DispatcherDecision
- execution with Python-controlled     -> handlers below (auth/validation/
  side effects                            side effects stay server-side)
- benchmark metrics                    -> TOOL_CALL_STATS (+ API-call savings)

No framework: plain dataclasses + async callables. Handlers may late-import
helpers from `app.api._qa_helpers` to avoid an import cycle while keeping the
response schema ownership on the API layer (handlers return ActionResult;
the caller wraps it into QAQueryResponse once).
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Dict, List, Optional

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Context / result containers


@dataclass
class PreviousAnswer:
    question: str
    answer: str
    articles: List[Any]
    # How those articles were found
    mode: Optional[str] = None

    @property
    def subject(self) -> Optional[Any]:
        """The article being discussed, when the answer was about one the user picked."""
        about_one = self.mode in ("title", "subject") or (
            self.mode == "previous" and len(self.articles) == 1
        )
        return self.articles[0] if about_one and self.articles else None


@dataclass
class ActionContext:
    """Everything an action handler may legitimately touch."""

    supabase: Any  # SupabaseService
    user_id: str
    discord_id: str
    query: str
    conversation_id: str
    decision: Any  # agent_dispatcher.DispatcherDecision
    started_at: float = field(default_factory=time.monotonic)
    # The last answer that listed articles, for follow-up questions
    previous: Optional[PreviousAnswer] = None
    # Set when the question was asked from an article
    article_id: Optional[str] = None


@dataclass
class ActionResult:
    """Domain outcome of one action; API layer converts to QAQueryResponse."""

    insights: List[str]
    articles: List[Any] = field(default_factory=list)
    recommendations: List[str] = field(default_factory=list)
    intent: str = "other"
    # Grounded-answer extension (search action only):
    answer: Optional[str] = None  # synthesized answer with [n] citations
    search_mode: Optional[str] = None  # 'vector' | 'keyword'


DEFAULT_CHAT_INSIGHTS = ["你好！有什麼想聊的技術話題嗎？"]
# Honest degraded reply for executor failures — the previous generic greeting
# masqueraded as a successful answer to whatever the user asked.
DEGRADED_QUERY_INSIGHTS = ["抱歉，系統暫時無法完成這項查詢，請稍後再試。"]

# ---------------------------------------------------------------------------
# Per-action call counters (report metric: tool usage & fallback share)

TOOL_CALL_STATS: Dict[str, int] = {}
_DEGRADED_FALLBACK_KEY = "__degraded_fallback__"
_UNKNOWN_ACTION_KEY = "__unknown_action__"


def _bump(key: str) -> None:
    TOOL_CALL_STATS[key] = TOOL_CALL_STATS.get(key, 0) + 1


def get_tool_call_stats() -> Dict[str, int]:
    """Return a copy of per-action invocation counters."""
    return dict(TOOL_CALL_STATS)


def reset_tool_call_stats() -> None:
    """Clear counters (used between benchmark runs and by tests)."""
    TOOL_CALL_STATS.clear()


# ---------------------------------------------------------------------------
# Registry core


@dataclass(frozen=True)
class ActionSpec:
    """One dispatcher-action: its prompt text and its executor."""

    name: str
    prompt_block: str  # curated instruction, rendered verbatim into the prompt
    handler: Callable[[ActionContext], Awaitable[ActionResult]]


def get_spec(name: str) -> Optional[ActionSpec]:
    return SPEC_INDEX.get(name)


def all_specs() -> List[ActionSpec]:
    """Registered actions in canonical catalog order."""
    return list(ACTION_SPECS)


def render_actions_catalog() -> str:
    """Number the prompt blocks exactly like the historical hand-written list."""
    return "\n".join(f"{i}. {spec.prompt_block}" for i, spec in enumerate(ACTION_SPECS, start=1))


# ---------------------------------------------------------------------------
# Chat fallback used by degraded paths and the legacy `else` branch


async def _run_chat(ctx: ActionContext) -> ActionResult:
    reply = getattr(ctx.decision, "reply_content", None)
    return ActionResult(
        insights=[reply or DEFAULT_CHAT_INSIGHTS[0]],
        intent="other",
    )


def fallback_result(reply: Optional[str] = None) -> ActionResult:
    """Non-async helper for callers that need an immediate degraded result."""
    return ActionResult(insights=[reply or DEFAULT_CHAT_INSIGHTS[0]], intent="other")


# ---------------------------------------------------------------------------
# Handlers (moved verbatim from the former elif chain; quirks preserved)
#
# Conventions kept from the original code:
#   * reply_content from the model wins over the generic success line
#   * failures log server-side and answer with a friendly message
# ---------------------------------------------------------------------------


async def run_record_preference(ctx: ActionContext) -> ActionResult:
    from app.api._qa_helpers import _store_preference

    memory = getattr(ctx.decision, "memory_to_record", None) or ctx.query
    if not await _store_preference(ctx.user_id, memory):
        return ActionResult(
            insights=["偏好學習已關閉。想指定推薦內容，可以到「今天」編輯探索記憶。"],
            intent="other",
        )

    # Trigger background summary update
    from app.services.auto_preference_summary import schedule_preference_summary_update

    try:
        schedule_preference_summary_update(ctx.user_id)
    except Exception:  # noqa: BLE001 - fire-and-forget scheduling
        pass

    reply = getattr(ctx.decision, "reply_content", None)
    return ActionResult(
        insights=[reply or "✅ 已為您記錄偏好！"],
        intent="preference",
    )


# Articles that may add what the one being discussed does not say
RELATED_ARTICLES = 3


async def _find_articles(ctx: ActionContext, search_query: str) -> Any:
    from app.api import _qa_helpers as helpers
    from app.qa_agent.query_routing import (
        asks_for_others,
        is_overview,
        named_article,
        names_something_else,
        referred_index,
        referred_numbers,
        refers_back,
    )

    title = named_article(ctx.query)
    if ctx.article_id or title:
        named = await (
            helpers._find_article("id", ctx.article_id)
            if ctx.article_id
            else helpers._find_article("title", title or "")
        )
        if named:
            return helpers.ArticleSearchOutcome([named], mode="title")
        if ctx.article_id:
            # Never answer a question about an unavailable article from unrelated search hits.
            return helpers.ArticleSearchOutcome([], mode="title")
    subject = ctx.previous.subject if ctx.previous else None
    new_search = asks_for_others(ctx.query)
    if ctx.previous and refers_back(ctx.query) and not (subject and new_search):
        earlier = ctx.previous.articles
        index = referred_index(ctx.query, len(earlier))
        if subject and index is None and not referred_numbers(ctx.query):
            return helpers.ArticleSearchOutcome(earlier, mode="subject")
        # When it is clear which one is meant, only that one, so it can be read in full.
        # Otherwise all of them, numbered as the user sees them.
        meant = earlier if index is None else [earlier[index]]
        return helpers.ArticleSearchOutcome(meant, mode="previous")
    if is_overview(ctx.query):
        recent = await helpers._recent_subscribed_articles(ctx.user_id)
        if recent:
            return helpers.ArticleSearchOutcome(recent, mode="recent")
    if subject and not new_search:
        text = await _full_text(ctx, [subject]) or ""
        new_search = names_something_else(ctx.query, f"{subject.title}\n{subject.summary}\n{text}")
    if subject and not new_search:
        # The user is still talking about this article. Others only add to it.
        related = await helpers._search_articles_by_query(
            f"{search_query} {subject.title}", user_id=ctx.user_id
        )
        others = [a for a in related.articles if str(a.article_id) != str(subject.article_id)]
        return helpers.ArticleSearchOutcome([subject, *others[:RELATED_ARTICLES]], mode="subject")
    found = await helpers._search_articles_by_query(search_query, user_id=ctx.user_id)
    if not found.articles and ctx.previous:
        # Nothing of its own to search for, so it continues the conversation.
        return helpers.ArticleSearchOutcome(ctx.previous.articles, mode="previous")
    return found


async def _full_text(ctx: ActionContext, articles: List[Any], mode: str = "") -> Optional[str]:
    """The text of the first article, when the question is about that one."""
    if len(articles) != 1 and mode != "subject":
        return None
    from app.services.article_reader import get_content

    try:
        return await get_content(ctx.supabase.client, articles[0].article_id)
    except Exception as exc:  # noqa: BLE001 - the summary still answers something
        logger.warning(f"Could not load the text of article {articles[0].article_id}: {exc}")
        return None


async def _own_stack_answer(ctx: ActionContext) -> ActionResult:
    """What changed in the technologies the user listed. Facts only, so no model is asked."""
    from app.api import _qa_helpers as helpers
    from app.services.stack_service import describe, get_stack

    english = not any("\u4e00" <= ch <= "\u9fff" for ch in ctx.query)
    items = await get_stack(ctx.supabase.client, ctx.user_id)
    if not items:
        text = (
            "I don't know what you use yet. Add your technologies under “What you use” on the "
            "Today page, then I can tell you what affects you."
            if english
            else "我還不知道你在用什麼。到「今天」頁的「你在用的技術」填一下，我就能告訴你哪些事會影響你。"
        )
        return ActionResult(insights=[text], intent="question", answer=text)

    lines = [
        f"- {describe(item, a, english)}" for item in items for a in item.alerts if not a.dismissed
    ]
    found = {article.id: article for item in items for article in item.articles}
    articles = (await helpers._articles_by_id(list(found)))[:5] if found else []
    parts = []
    if lines:
        head = "What changed in what you use:" if english else "你在用的技術有這些變化："
        parts.append(head + "\n" + "\n".join(lines))
    else:
        parts.append(
            "No support deadlines, exploited flaws or new releases in what you use lately."
            if english
            else "你在用的技術，最近沒有查到停止支援、被攻擊的漏洞或新版本。"
        )
    if articles:
        head = "Recent articles about it:" if english else "最近提到它們的文章："
        points = [
            f"- {found[a.article_id].point or a.title} [{n}]" for n, a in enumerate(articles, 1)
        ]
        parts.append(head + "\n" + "\n".join(points))
    if unknown := [item.name for item in items if not item.known]:
        names = "、".join(unknown)
        parts.append(f"No version data for: {names}." if english else f"查不到版本資料：{names}，只能比對文章。")
    answer = "\n\n".join(parts)
    return ActionResult(
        insights=[answer], articles=articles, intent="question", answer=answer, search_mode="stack"
    )


async def _own_stack_note(ctx: ActionContext) -> str:
    """What the user runs, so that "does this affect me?" can be answered."""
    from app.services.stack_service import describe, get_stack

    try:
        items = await get_stack(ctx.supabase.client, ctx.user_id)
    except Exception as exc:  # noqa: BLE001 - the question can be answered without it
        logger.warning(f"Could not load the technologies of the user: {exc}")
        return ""
    if not items:
        return ""
    lines = [item.name for item in items]
    lines += [
        re.sub(r"\[([^]]+)\]\([^)]+\)", r"\1", describe(item, alert))
        for item in items
        for alert in item.alerts
        if alert.kind != "release"
    ]
    return "\n（使用者在用的技術，可以直接引用，不需要標編號。文章要求的版本比使用者的新時要明說：" + "；".join(lines) + "）"


async def run_search(ctx: ActionContext) -> ActionResult:
    from app.api._qa_helpers import _get_article_index_stats
    from app.core.ai_busy import AIBusyError
    from app.qa_agent.grounded_synthesis import (
        NOT_FOUND,
        NOT_FOUND_EN,
        keep_cited,
        synthesize_grounded_answer,
    )
    from app.qa_agent.query_routing import about_own_stack, concerns_user, points_here

    # "Will this affect me?" asks about the article being discussed.
    about_subject = bool(ctx.previous and ctx.previous.subject and points_here(ctx.query))
    if ctx.article_id is None and not about_subject and about_own_stack(ctx.query):
        return await _own_stack_answer(ctx)

    search_query = getattr(ctx.decision, "search_query", None) or ctx.query
    outcome = await _find_articles(ctx, search_query)
    articles = list(outcome.articles)

    if not articles:
        # Tell users what the index actually covers instead of a bare retry hint.
        stats = await _get_article_index_stats()
        if stats:
            scope = f"目前索引涵蓋 {stats['total']} 篇文章"
            earliest, latest = stats.get("earliest"), stats.get("latest")
            if earliest and latest:
                scope += f"（最早 {earliest} 至最新 {latest}）"
            elif earliest:
                scope += f"（最早 {earliest}）"
            insights = [f"找不到與「{search_query}」直接相關的文章。{scope}。試試換個關鍵字，或擴大主題範圍。"]
        else:
            insights = ["找不到相關文章。試試換個關鍵字，或先訂閱更多 RSS 來源。"]
        return ActionResult(
            insights=insights, intent="question", search_mode=getattr(outcome, "mode", None)
        )

    previous = (ctx.previous.question, ctx.previous.answer) if ctx.previous else None
    question = ctx.query
    if outcome.mode == "previous" and len(articles) == 1:
        # The article is numbered [1] below, whatever its number was before.
        question += f"\n（使用者指的是《{articles[0].title}》）"
    elif outcome.mode == "subject" and len(articles) > 1:
        question += (
            f"\n（這段對話在談 [1]《{articles[0].title}》。先根據 [1] 回答；[1] 沒有寫到的，"
            "先說這篇沒有提到，再用其他篇補充，並說明那是另一篇文章；其他篇和問題無關就完全不要提。只有問題明顯換了主題時才不提 [1]。）"
        )
    if concerns_user(ctx.query):
        question += await _own_stack_note(ctx)
    answer: Optional[str] = None
    try:
        answer = await synthesize_grounded_answer(
            question,
            articles,
            previous=previous,
            full_text=await _full_text(ctx, articles, outcome.mode),
        )
    except AIBusyError as busy:
        # The search itself worked, so show what it found.
        insights = [f"{busy.message}先列出相關文章："]
        articles = articles[:5]
    else:
        if answer in (NOT_FOUND, NOT_FOUND_EN):
            articles = articles[:3]
            insights = [answer]
        elif answer:
            subject = articles[0] if outcome.mode == "subject" else None
            answer, articles = keep_cited(answer, articles, lead=subject is not None)
            if subject and (not articles or articles[0] is not subject):
                outcome.mode = "vector"  # The answer moved on to something else.
            if outcome.outside_subscriptions and articles:
                answer = f"你訂閱的來源裡沒有相關文章，以下來自其他來源。\n\n{answer}"
            insights = [answer]
        else:
            articles = articles[:5]
            insights = [f"已為您搜尋關於「{search_query}」的相關文章："]

    return ActionResult(
        insights=insights,
        articles=articles,
        intent="question",
        answer=answer,
        search_mode=outcome.mode,
    )


async def _preferences_executor(ctx: ActionContext):
    from app.repositories.user_notification_preferences import (
        UserNotificationPreferencesRepository,
    )
    from app.services.preference_service import PreferenceService

    prefs_repo = UserNotificationPreferencesRepository(ctx.supabase.client)
    pref_service = PreferenceService(prefs_repo)
    return prefs_repo, pref_service


async def run_update_notification_frequency(ctx: ActionContext) -> ActionResult:
    args = ctx.decision.action_args
    frequency = args.frequency
    reply = getattr(ctx.decision, "reply_content", None)
    if frequency in ("daily", "weekly", "monthly", "disabled"):  # defense in depth
        try:
            _, pref_service = await _preferences_executor(ctx)
            from app.schemas.user_notification_preferences import (
                UpdateUserNotificationPreferencesRequest,
            )

            updates = UpdateUserNotificationPreferencesRequest(frequency=frequency)
            await pref_service.update_preferences(ctx.user_id, updates, source="agent")
            logger.info(f"Successfully updated frequency to {frequency} for user {ctx.user_id}")
        except Exception as e:  # noqa: BLE001
            logger.error(f"Failed to update frequency in agent dispatcher: {e}")
            reply = "抱歉，設定推送頻率時發生錯誤，請稍後再試。"

    return ActionResult(
        insights=[reply or f"✅ 已為您將通知頻率更新為：{frequency}！"],
        intent="preference",
    )


async def run_update_timezone(ctx: ActionContext) -> ActionResult:
    timezone = ctx.decision.action_args.timezone or "Asia/Taipei"
    reply = getattr(ctx.decision, "reply_content", None)
    try:
        _, pref_service = await _preferences_executor(ctx)
        from app.schemas.user_notification_preferences import (
            UpdateUserNotificationPreferencesRequest,
        )

        updates = UpdateUserNotificationPreferencesRequest(timezone=timezone)
        await pref_service.update_preferences(ctx.user_id, updates, source="agent")
        logger.info(f"Successfully updated timezone to {timezone} for user {ctx.user_id}")
    except Exception as e:  # noqa: BLE001
        logger.error(f"Failed to update timezone in agent dispatcher: {e}")
        reply = "抱歉，設定時區時發生錯誤，請稍後再試。"

    return ActionResult(
        insights=[reply or f"✅ 已為您將時區更新為：{timezone}！"],
        intent="preference",
    )


async def run_toggle_notifications(ctx: ActionContext) -> ActionResult:
    enabled = ctx.decision.action_args.enabled
    reply = getattr(ctx.decision, "reply_content", None)
    if enabled is not None:
        try:
            _, pref_service = await _preferences_executor(ctx)
            from app.schemas.user_notification_preferences import (
                UpdateUserNotificationPreferencesRequest,
            )

            updates = UpdateUserNotificationPreferencesRequest(dm_enabled=bool(enabled))
            await pref_service.update_preferences(ctx.user_id, updates, source="agent")
            logger.info(f"Successfully toggled notifications to {enabled} for user {ctx.user_id}")
        except Exception as e:  # noqa: BLE001
            logger.error(f"Failed to toggle notifications in agent dispatcher: {e}")
            reply = "抱歉，切換通知設定時發生錯誤，請稍後再試。"

    status_str = "開啟" if enabled else "關閉"
    return ActionResult(
        insights=[reply or f"✅ 已為您{status_str}推送通知！"],
        intent="preference",
    )


async def run_subscribe_rss(ctx: ActionContext) -> ActionResult:
    from app.core.url_guard import classify_target

    reply_content = getattr(ctx.decision, "reply_content", None)
    args = ctx.decision.action_args
    feed_url = args.feed_url
    feed_name = args.feed_name or "技術來源"

    # SSRF boundary (audit fix 2026-12-02): a chat instruction previously could
    # register any private URL that the scheduler would later fetch.
    if feed_url and not classify_target(feed_url).allowed:
        return ActionResult(
            insights=[f"抱歉，這個網址無法訂閱（僅接受公開的 http/https RSS 來源）：{feed_url}"],
            intent="other",
        )

    if feed_url and ctx.discord_id:
        try:
            # 1. Look up if feed already exists
            feed_id = await ctx.supabase.find_feed_by_url(feed_url)
            if not feed_id:
                # 2. Create feed first
                feed_id = await ctx.supabase.create_feed(
                    url=feed_url,
                    name=feed_name,
                    category="Technology",
                    created_by=ctx.user_id,
                )
            # 3. Subscribe user to feed
            await ctx.supabase.subscribe_to_feed(ctx.discord_id, feed_id)
            logger.info(f"Successfully subscribed user {ctx.discord_id} to feed {feed_id}")
        except Exception as e:  # noqa: BLE001
            logger.error(f"Failed to subscribe user to feed in agent dispatcher: {e}")
            reply_content = f"抱歉，訂閱 RSS 來源時發生錯誤：{e}"
    elif not ctx.discord_id:
        reply_content = "請先在 Discord 中註冊以訂閱 RSS 來源！"

    return ActionResult(
        insights=[reply_content or f"✅ 已為您成功訂閱 RSS 來源：{feed_name}！"],
        intent="other",
    )


async def run_unsubscribe_rss(ctx: ActionContext) -> ActionResult:
    reply_content = getattr(ctx.decision, "reply_content", None)
    feed_name = ctx.decision.action_args.feed_name
    if feed_name and ctx.discord_id:
        try:
            # 1. Fetch user subscriptions
            subs = await ctx.supabase.get_user_subscriptions(ctx.discord_id)
            matched_sub = None
            for sub in subs:
                # Case insensitive name search or partial match
                if feed_name.lower() in sub.name.lower() or sub.name.lower() in feed_name.lower():
                    matched_sub = sub
                    break
            if matched_sub:
                # 2. Unsubscribe
                await ctx.supabase.unsubscribe_from_feed(ctx.discord_id, matched_sub.feed_id)
                logger.info(
                    f"Successfully unsubscribed user {ctx.discord_id} "
                    f"from feed {matched_sub.feed_id}"
                )
            else:
                reply_content = f"抱歉，在您的訂閱清單中找不到名為「{feed_name}」的來源。"
        except Exception as e:  # noqa: BLE001
            logger.error(f"Failed to unsubscribe user from feed in agent dispatcher: {e}")
            reply_content = "抱歉，取消訂閱時發生錯誤，請稍後再試。"
    elif not ctx.discord_id:
        reply_content = "請先在 Discord 中註冊以管理訂閱！"

    return ActionResult(
        insights=[reply_content or f"✅ 已為您成功取消訂閱 RSS 來源：{feed_name}！"],
        intent="other",
    )


# ---------------------------------------------------------------------------
# Catalog — canonical order matches the historical prompt exactly
# (prompt texts copied verbatim from the previous hand-written dispatcher
# prompt so model-facing behaviour is unchanged).


async def run_chat(ctx: ActionContext) -> ActionResult:
    return await _run_chat(ctx)


ACTION_SPECS: List[ActionSpec] = [
    ActionSpec(
        name="chat",
        prompt_block=(
            "`chat`：使用者在進行閒聊、打招呼、詢問一般技術概念或詢問系統功能/詢問你能做什麼（如「你擁有什麼功能？」、「你能做什麼？」）。\n"
            "   - 你需要在 `reply_content` 中以極具排版美感、條理清晰的繁體中文 Markdown 格式詳細向使用者介紹你的強大功能（分段條列上述「個人化新聞與推薦」、「訂閱與待讀清單管理」、「個人化推送與勿擾設定」三大模塊），並鼓勵他直接與你對話調整設定或使用斜線指令。"
        ),
        handler=run_chat,
    ),
    ActionSpec(
        name="record_preference",
        prompt_block=(
            "`record_preference`：使用者表達了他喜歡/不喜歡的主題（例如「我想多看一些系統設計的文章」）。你需要回覆已記錄，並將提取出的具體偏好寫在 `memory_to_record` 中。"
        ),
        handler=run_record_preference,
    ),
    ActionSpec(
        name="search",
        prompt_block=(
            "`search`：使用者**明確要求搜尋特定主題的文章**（例如「幫我找找關於 AI 的新技術文章」）。你需要提供對應的搜尋技術關鍵字寫在 `search_query` 中，此時 `reply_content` 應設為 null。"
        ),
        handler=run_search,
    ),
    ActionSpec(
        name="update_notification_frequency",
        prompt_block=(
            "`update_notification_frequency`：使用者明確希望修改他的通知推播頻率（例如「我想每天收到通知」、「改為每週推送」、「關閉推播推薦」）。\n"
            "   - 你需要在 `action_args` 的 `frequency` 中填入對應的值：'daily' | 'weekly' | 'monthly' | 'disabled'。同時在 `reply_content` 中給予溫暖的回覆，確認你已幫他完成修改。"
        ),
        handler=run_update_notification_frequency,
    ),
    ActionSpec(
        name="update_timezone",
        prompt_block=(
            "`update_timezone`：使用者明確希望修改他的時區設定（例如「幫我把時區改成台北」）。\n"
            "   - 你需要在 `action_args` 的 `timezone` 中填入對應的值（例如 'Asia/Taipei'）。同時在 `reply_content` 中確認已幫他完成修改。"
        ),
        handler=run_update_timezone,
    ),
    ActionSpec(
        name="toggle_notifications",
        prompt_block=(
            "`toggle_notifications`：使用者希望開啟或關閉他的推送通知功能（例如「關閉通知」、「開啟通知」、「不要再發推送給我了」）。\n"
            "   - 你需要在 `action_args` 的 `enabled` 中填入 true 或 false。同時在 `reply_content` 中確認已幫他完成修改。"
        ),
        handler=run_toggle_notifications,
    ),
    ActionSpec(
        name="subscribe_rss",
        prompt_block=(
            "`subscribe_rss`：使用者明確要求訂閱某個特定的 RSS 網址（例如「幫我訂閱這個來源：https://example.com/rss」）。\n"
            "   - 你需要在 `action_args` 的 `feed_url` 中填入該網址，並在 `feed_name` 中填入該來源的名稱（若沒提供，可以從網域推測出一個合適的名稱）。同時在 `reply_content` 中確認已幫他完成訂閱。"
        ),
        handler=run_subscribe_rss,
    ),
    ActionSpec(
        name="unsubscribe_rss",
        prompt_block=(
            "`unsubscribe_rss`：使用者要求取消訂閱某個 RSS 來源（例如「幫我取消訂閱：Simon Willison」）。\n"
            "   - 你需要在 `action_args` 的 `feed_name` 中填入要取消的訂閱名稱。同時在 `reply_content` 中確認已幫他完成取消訂閱。"
        ),
        handler=run_unsubscribe_rss,
    ),
]

SPEC_INDEX: Dict[str, ActionSpec] = {spec.name: spec for spec in ACTION_SPECS}


# ---------------------------------------------------------------------------
# Execution entry point


async def execute_action(ctx: ActionContext) -> ActionResult:
    """Run the registered handler for ctx.decision.action, counting calls.

    Accepts either a validated DispatcherDecision or the raw dict produced by
    QAAgentDispatcher.dispatch() (which model-dumps its normalized decision);
    dicts are re-validated here so the typed contract holds regardless of the
    caller. Unknown actions degrade to chat (legacy `else` semantics) with
    their own counter so benchmarks can see invented-action frequency.
    """
    decision = ctx.decision
    if not hasattr(decision, "action"):
        # raw mapping path (e.g. dispatcher.model_dump() output / test mocks)
        from app.qa_agent.agent_dispatcher import (
            DispatcherDecision,
            _normalize_decision_payload,
        )

        try:
            decision = DispatcherDecision.model_validate(_normalize_decision_payload(decision))
        except Exception as exc:  # noqa: BLE001 - malformed payload degrades
            _bump(_DEGRADED_FALLBACK_KEY)
            logger.warning(f"Dispatch payload failed re-validation: {exc}")
            return fallback_result()

    name = getattr(decision, "action", None)
    spec = SPEC_INDEX.get(str(name)) if name else None
    if spec is None:
        _bump(_UNKNOWN_ACTION_KEY)
        _bump("chat")
        logger.warning(f"Unknown dispatcher action {name!r}; degrading to chat.")
        return fallback_result()

    # bind the possibly-rebuilt decision back onto the context
    ctx.decision = decision

    _bump(spec.name)
    try:
        return await spec.handler(ctx)
    except Exception as exc:  # noqa: BLE001 - executor isolation
        _bump(_DEGRADED_FALLBACK_KEY)
        logger.exception(
            f"Action '{spec.name}' raised; degrading to honest error reply. Error: {exc}"
        )
        return fallback_result(reply=DEGRADED_QUERY_INSIGHTS[0])
