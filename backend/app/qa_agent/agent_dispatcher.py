import json
import re
from typing import Any, Dict, List, Literal, Optional

from openai import APIConnectionError, APITimeoutError, RateLimitError
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.ai_busy import AIBusyError
from app.core.groq_pacing import background_pacer
from app.core.logger import get_logger
from app.core.model_config import fast_model, smart_model
from app.qa_agent.action_registry import render_actions_catalog
from app.services.llm_service import LLMService
from app.services.supabase_service import SupabaseService

logger = get_logger(__name__)

# Backwards-compatible aliases (tests import these). Import-time snapshots of
# the centralized defaults; live code paths use per-instance resolution.
EVAL_MODEL = fast_model()
SUMMARIZE_MODEL = smart_model()

_MISPLACED_ARG_KEYS = ("frequency", "timezone", "enabled", "feed_url", "feed_name")


def _normalize_decision_payload(parsed: Any) -> Any:
    """Move known action args misplaced at the JSON top level into action_args.

    Models occasionally emit {"enabled": true} next to {"action_args": {...}}
    instead of nesting it; without this the field was silently dropped and the
    action degraded to chat even though the intent was clear.
    """
    if not isinstance(parsed, dict):
        return parsed
    parsed = dict(parsed)
    args = parsed.get("action_args")
    args = dict(args) if isinstance(args, dict) else {}
    for key in _MISPLACED_ARG_KEYS:
        if key in parsed and key not in args:
            args[key] = parsed.pop(key)
    parsed["action_args"] = args
    return parsed


# Typed contract for the dispatcher's JSON decision (audit fix 2026-12-02:
# previously `json.loads(strict=False)` output was trusted verbatim and passed
# straight to the executors).
AllowedAction = Literal[
    "chat",
    "record_preference",
    "search",
    "update_notification_frequency",
    "update_timezone",
    "toggle_notifications",
    "subscribe_rss",
    "unsubscribe_rss",
]


class DispatcherActionArgs(BaseModel):
    """Typed args container for dispatcher actions."""

    model_config = ConfigDict(extra="ignore")

    frequency: Optional[Literal["daily", "weekly", "monthly", "disabled"]] = None
    timezone: Optional[str] = None
    enabled: Optional[bool] = None
    feed_url: Optional[str] = None
    feed_name: Optional[str] = None


class DispatcherDecision(BaseModel):
    """Validated shape a dispatch must produce before execution."""

    thought: str = ""
    action: AllowedAction
    search_query: Optional[str] = None
    memory_to_record: Optional[str] = None
    action_args: DispatcherActionArgs = Field(default_factory=DispatcherActionArgs)
    reply_content: Optional[str] = None

    @field_validator("search_query", "memory_to_record", "reply_content")
    @classmethod
    def _blank_to_none(cls, v: Optional[str]) -> Optional[str]:
        if isinstance(v, str):
            v = v.strip()
            return v or None
        return v

    def problems(self) -> list[str]:
        """Business-rule gaps that make the chosen action unexecutable."""
        issues: list[str] = []
        if self.action == "search" and not self.search_query:
            issues.append("action=search requires search_query")
        if self.action == "record_preference" and not self.memory_to_record:
            issues.append("action=record_preference requires memory_to_record")
        if self.action == "update_notification_frequency" and not self.action_args.frequency:
            issues.append("update_notification_frequency requires frequency")
        if self.action == "update_timezone" and not self.action_args.timezone:
            issues.append("update_timezone requires timezone")
        if self.action == "toggle_notifications" and self.action_args.enabled is None:
            issues.append("toggle_notifications requires enabled")
        if self.action == "subscribe_rss" and not self.action_args.feed_url:
            issues.append("subscribe_rss requires feed_url")
        if self.action == "unsubscribe_rss" and not self.action_args.feed_name:
            issues.append("unsubscribe_rss requires feed_name")
        return issues


class QAAgentDispatcher:
    def __init__(
        self,
        supabase_service: Optional[SupabaseService] = None,
        llm_service: Optional[LLMService] = None,
    ):
        self.supabase_service = supabase_service or SupabaseService()
        self.llm_service = llm_service or LLMService()

    async def dispatch(
        self,
        user_id: str,
        discord_id: str,
        query: str,
        history_turns: Optional[List[Dict[str, Any]]] = None,
        platform: str = "web",
    ) -> Dict[str, Any]:
        """
        Dispatch user query based on intent, system state, subscriptions, and preferences.
        Returns a dictionary containing:
        - action: 'chat' | 'record_preference' | 'search'
        - search_query: str | None
        - memory_to_record: str | None
        - reply_content: str | None
        """
        # 1. Fetch user preference profile
        pref_summary = "尚無偏好摘要。在對話中告訴我你喜歡或不喜歡的主題（例如『我偏好系統設計』），我會幫你記住！"
        try:
            resp = (
                self.supabase_service.client.table("preference_model")
                .select("preference_summary")
                .eq("user_id", user_id)
                .single()
                .execute()
            )
            if resp.data:
                pref_summary = resp.data.get("preference_summary") or pref_summary
        except Exception as e:
            logger.warning(f"Failed to fetch preference profile for user {user_id}: {e}")

        # 2. The feed names only matter for unsubscribing; the full list is long.
        subs_text = ""
        if re.search(r"訂閱|取消|unsubscribe", query, re.IGNORECASE):
            try:
                subscriptions = await self.supabase_service.get_user_subscriptions(discord_id)
                subs_text = "使用者訂閱的來源：" + "、".join(sub.name for sub in subscriptions or [])
            except Exception as e:
                logger.warning(f"Failed to fetch subscriptions for user {discord_id}: {e}")

        # 3. Format history turns
        history_text = "無前述對話歷史。"
        if history_turns:
            hist_lines = []
            for turn in history_turns[-5:]:  # limit to last 5 turns for efficiency
                role = "User" if turn.get("is_user") else "Assistant"
                plat = turn.get("platform", "web")
                text = turn.get("content", "")
                hist_lines.append(f"{role} ({plat}): {text[:300]}")
            history_text = "\n".join(hist_lines)

        # 4. Construct System Prompt
        system_prompt = (
            "你是技術新聞網站 Tech News Agent 的助理。判斷使用者的訊息該執行哪個動作，並用繁體中文（台灣用語）簡短回覆。\n\n"
            f"使用者目前在{'網頁' if platform == 'web' else ' Discord 私訊'}。網站功能（介紹時附上連結，只列相關的）：\n"
            "- [文章](/app/articles)：訂閱來源的文章與 AI 摘要\n"
            "- [問答](/app/chat)：針對文章提問，回答附出處\n"
            "- [閱讀清單](/app/reading-list)：稍後讀與評分\n"
            "- [學習路徑](/app/learning)、[知識圖譜](/app/knowledge-graph)：照順序學一項技術\n"
            "- [每週洞察](/app/insights)：近七天的主題\n"
            "- [訂閱管理](/app/subscriptions)、[通知設定](/app/settings/notifications)\n"
            "Discord 指令：/ask、/news_now、/reading_list、/add_feed、/list_feeds、/notifications、/quiet-hours\n\n"
            f"使用者的偏好摘要：{pref_summary}\n"
            f"{subs_text}\n\n"
            f"【多輪對話歷史】\n{history_text}\n\n"
            "【你必須採取的行動（Action）類型】\n"
            f"分析使用者目前的輸入，並從中選擇一個行動（Action）：\n{render_actions_catalog()}\n\n"
            "【路由原則】對於具體的技術問題、事實型提問，或使用者想了解某主題的相關文章時，優先選擇 `search`，"
            "以便引用索引中的真實文章作為回答依據；不要在沒有任何檢索的情況下用 `chat` 直接回答具體技術細節"
            "（`chat` 保留給閒聊、打招呼與系統功能介紹）。\n\n"
            "【輸出規範】\n"
            "你必須且只能輸出一個合法的 JSON 字串，不得包含 any Markdown 標籤（如 ```json）或多餘字元。JSON 格式必須如下：\n"
            "{\n"
            '  "thought": "你的思考鏈（中文），分析使用者的意圖與背景知識",\n'
            '  "action": "chat" | "record_preference" | "search" | "update_notification_frequency" | "update_timezone" | "toggle_notifications" | "subscribe_rss" | "unsubscribe_rss",\n'
            '  "search_query": "如果 action 是 search，此處填入搜尋關鍵字，否則為 null",\n'
            '  "memory_to_record": "如果 action 是 record_preference，此處填入提取的偏好設定，否則為 null",\n'
            '  "action_args": {\n'
            '    "frequency": "daily" | "weekly" | "monthly" | "disabled" 或 null,\n'
            '    "timezone": "例如 Asia/Taipei" 或 null,\n'
            '    "enabled": true | false 或 null,\n'
            '    "feed_url": "RSS URL" 或 null,\n'
            '    "feed_name": "訂閱來源名稱" 或 null\n'
            "  },\n"
            '  "reply_content": "對話回覆，確認執行的設定，或回答技術話題，不可為 null（search 除外）"\n'
            "}"
        )

        user_prompt = f"使用者目前輸入：{query}"

        # 5. Call LLM
        background_pacer.note_interactive()
        try:

            async def make_api_call():
                return await self.llm_service.client.chat.completions.create(
                    model=self.llm_service.eval_model,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    temperature=0.2,  # low temp for maximum consistency in JSON output
                    max_tokens=800,
                )

            response = await self.llm_service._call_groq(
                make_api_call, context=f"agent_dispatcher(query='{query[:50]}')"
            )

            raw_content = response.choices[0].message.content
            if not raw_content:
                raise ValueError("Empty response from Groq")

            # Clean potential markdown fences
            cleaned_content = raw_content.strip()
            if cleaned_content.startswith("```"):
                cleaned_content = re.sub(r"^```[a-zA-Z]*\s*", "", cleaned_content)
                cleaned_content = re.sub(r"\s*```$", "", cleaned_content)
            cleaned_content = cleaned_content.strip()

            parsed = json.loads(cleaned_content, strict=False)

            # Audit fix (2026-12-02): validate the decision contract before any
            # executor runs. Bad/missing payloads degrade to plain chat instead
            # of executing half-defined side effects.
            try:
                decision = DispatcherDecision.model_validate(_normalize_decision_payload(parsed))
            except Exception as ve:  # pydantic ValidationError
                logger.warning(f"Dispatcher decision failed schema validation: {ve}")
                return self._fallback()

            issues = decision.problems()
            if issues:
                logger.warning(
                    f"Dispatcher chose '{decision.action}' but payload is incomplete "
                    f"({issues}); degrading to chat."
                )
                return self._fallback(thought=f"Incomplete action payload: {'; '.join(issues)}")

            logger.info(f"Dispatcher successfully routed query with action={decision.action}")
            return decision.model_dump()

        except (APIConnectionError, APITimeoutError, RateLimitError) as e:
            raise AIBusyError(e) from e
        except Exception as e:
            # Treat an unreadable decision as what most messages are: a question.
            logger.error(
                f"Dispatcher failed to process or parse response: {e}. "
                f"Raw content was: {locals().get('raw_content')}"
            )
            return DispatcherDecision(action="search", search_query=query).model_dump()

    @staticmethod
    def _fallback(
        thought: str = "Fallback to basic chat due to parsing or API error.",
    ) -> Dict[str, Any]:
        """Safe fallback decision (plain chat reply)."""
        return {
            "thought": thought,
            "action": "chat",
            "search_query": None,
            "memory_to_record": None,
            "reply_content": "你好！我是你的個人技術新聞助理。很高興與你交流！今天想看什麼方面的技術文章，或者有什麼技術偏好想跟我說嗎？",
        }
