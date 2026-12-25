from __future__ import annotations

import asyncio
import re
from datetime import datetime, timezone
from typing import Any, Callable, Optional
from uuid import UUID

from app.core.logger import get_logger
from app.repositories.conversation import ConversationRepository
from app.repositories.message import MessageRepository
from app.services.llm_service import LLMService
from app.services.supabase_service import SupabaseService

logger = get_logger(__name__)

DEFAULT_TOKEN_LIMIT = 3000
DEFAULT_RECENT_MESSAGE_COUNT = 8
DEFAULT_SYSTEM_PROMPT = (
    "你是 Tech News Agent 的技術助理。請根據提供的摘要記憶、相關文章脈絡與最近對話，"
    "給出準確、可行、可追溯到脈絡的回答。若資訊不足，請明確說明。"
    "你手上只有文章的標題與摘要，摘要沒寫的細節要說「摘要沒有提到」，不可編造。"
    "術語或基本概念若文章沒有解釋，用你的知識回答，並在該段開頭標明「（一般知識）」。"
    "引用文章時，在句尾以 [n] 標記，n 只能是本次「相關文章」中的編號；"
    "不要自行列出來源清單，系統會附上。"
)

_GREETINGS = {"hi", "hello", "hey", "嗨", "哈囉", "你好", "你好啊", "您好", "早安", "午安", "晚安"}
_GREETING_REPLY = "嗨！我可以根據你的技術文章庫回答問題，例如：\n" "- 最近有什麼關於 AI 的文章？\n" "- Rust 最近有什麼更新？\n" "想了解什麼呢？"

# The event loop only keeps weak references to tasks; hold them until done.
_background_tasks: set[asyncio.Task[None]] = set()


def is_greeting(text: str) -> bool:
    return text.strip().strip("!！.。~～,， ").lower() in _GREETINGS


class ThreadMemoryService:
    def __init__(
        self,
        supabase_service: Optional[SupabaseService] = None,
        llm_service: Optional[LLMService] = None,
        token_limit: int = DEFAULT_TOKEN_LIMIT,
        recent_message_count: int = DEFAULT_RECENT_MESSAGE_COUNT,
    ) -> None:
        self.supabase_service = supabase_service or SupabaseService()
        self.llm_service = llm_service or LLMService()
        self.token_limit = token_limit
        self.recent_message_count = recent_message_count
        self._conversation_repo = ConversationRepository(self.supabase_service.client)
        self._message_repo = MessageRepository(self.supabase_service.client)

    @staticmethod
    def estimate_tokens(text: str) -> int:
        if not text:
            return 0
        cjk_chars = len(re.findall(r"[\u4e00-\u9fff]", text))
        latin_words = len(re.findall(r"\b\w+\b", text))
        return max(1, cjk_chars + int(latin_words * 0.75))

    async def get_or_create_thread_conversation(
        self,
        user_id: str,
        thread_id: str,
        title: str,
        article_id: Optional[str] = None,
    ):
        existing = await self._conversation_repo.get_conversation_by_thread_id(
            user_id=user_id, thread_id=thread_id
        )
        if existing:
            return existing

        metadata: dict[str, str] = {"source": "discord_thread"}
        if article_id:
            metadata["article_id"] = article_id

        return await self._conversation_repo.create_conversation(
            user_id=user_id,
            title=title[:120],
            platform="discord",
            metadata=metadata,
            thread_id=thread_id,
        )

    async def save_user_message(
        self, conversation_id: str | UUID, thread_id: str, query: str
    ) -> None:
        await self._message_repo.add_message(
            conversation_id=conversation_id,
            role="user",
            content=query,
            platform="discord",
            thread_id=thread_id,
            approx_tokens=self.estimate_tokens(query),
        )

    async def save_assistant_message(
        self, conversation_id: str | UUID, thread_id: str, content: str
    ) -> None:
        await self._message_repo.add_message(
            conversation_id=conversation_id,
            role="assistant",
            content=content,
            platform="discord",
            thread_id=thread_id,
            approx_tokens=self.estimate_tokens(content),
        )

    async def get_recent_messages(self, thread_id: str) -> list[dict[str, str]]:
        messages = await self._message_repo.get_messages_by_thread(
            thread_id=thread_id, limit=self.recent_message_count * 2, ascending=False
        )
        messages.reverse()
        # Old [n] markers point at an earlier article list, not the current one.
        return [
            {
                "role": msg.role,
                "content": re.sub(r"\s*\[\d{1,2}\]", "", msg.content)
                if msg.role == "assistant"
                else msg.content,
            }
            for msg in messages
        ]

    async def get_unsummarized_messages(self, thread_id: str) -> list:
        return await self._message_repo.get_messages_by_thread(
            thread_id=thread_id, limit=200, ascending=True, unsummarized_only=True
        )

    @staticmethod
    def _format_rag_context(articles: list) -> str:
        if not articles:
            return ""
        parts: list[str] = []
        for idx, article in enumerate(articles[:5], start=1):
            parts.append(f"[{idx}] 標題: {article.title}\n摘要: {article.summary}\n連結: {article.url}")
        return "\n\n".join(parts)

    async def build_prompt_payload(
        self, conversation_id: str | UUID, thread_id: str, articles: list
    ) -> dict:
        row = (
            self.supabase_service.client.table("conversations")
            .select("summary_buffer")
            .eq("id", str(conversation_id))
            .limit(1)
            .execute()
        )
        summary = row.data[0].get("summary_buffer") if row.data else ""
        recent_messages = await self.get_recent_messages(thread_id)
        return {
            "summary": summary or "",
            "rag_context": self._format_rag_context(articles),
            "recent_messages": recent_messages,
        }

    async def should_compress(self, conversation_id: str | UUID, thread_id: str) -> bool:
        conversation_row = (
            self.supabase_service.client.table("conversations")
            .select("summary_buffer")
            .eq("id", str(conversation_id))
            .limit(1)
            .execute()
        )
        summary_tokens = 0
        if conversation_row.data:
            summary_tokens = self.estimate_tokens(
                conversation_row.data[0].get("summary_buffer") or ""
            )

        unsummarized = await self.get_unsummarized_messages(thread_id)
        unsummarized_tokens = sum((msg.approx_tokens or 0) for msg in unsummarized)
        return summary_tokens + unsummarized_tokens >= self.token_limit

    async def compress_history(self, conversation_id: str | UUID, thread_id: str) -> None:
        unsummarized = await self.get_unsummarized_messages(thread_id)
        if len(unsummarized) <= self.recent_message_count * 2:
            return

        to_summarize = unsummarized[: -self.recent_message_count * 2]
        latest_kept = unsummarized[-self.recent_message_count * 2 :]

        old_summary_resp = (
            self.supabase_service.client.table("conversations")
            .select("summary_buffer")
            .eq("id", str(conversation_id))
            .limit(1)
            .execute()
        )
        old_summary = (
            old_summary_resp.data[0].get("summary_buffer", "") if old_summary_resp.data else ""
        )

        history_lines = []
        if old_summary:
            history_lines.append(f"既有摘要:\n{old_summary}")
        history_lines.append("新增歷史對話:")
        for msg in to_summarize:
            history_lines.append(f"{msg.role}: {msg.content}")
        history_text = "\n".join(history_lines)

        summary = await self.llm_service.summarize_conversation_buffer(history_text)

        now_iso = datetime.now(timezone.utc).isoformat()
        self.supabase_service.client.table("conversations").update(
            {
                "summary_buffer": summary,
                "summary_updated_at": now_iso,
                "summarized_until_message_at": to_summarize[-1].created_at.isoformat(),
                "approx_token_count": self.estimate_tokens(summary)
                + sum((m.approx_tokens or 0) for m in latest_kept),
            }
        ).eq("id", str(conversation_id)).execute()

        for msg in to_summarize:
            self.supabase_service.client.table("conversation_messages").update(
                {"is_summarized": True}
            ).eq("id", str(msg.id)).execute()

    async def maybe_schedule_compression(
        self,
        conversation_id: str | UUID,
        thread_id: str,
        schedule_func: Optional[Callable[..., Any]] = None,
    ) -> None:
        if not await self.should_compress(conversation_id, thread_id):
            return

        if schedule_func:
            schedule_func(self.compress_history, conversation_id, thread_id)
            return

        # The bot shares the web process's event loop, so run it in-process.
        task = asyncio.create_task(self._compress_in_background(conversation_id, thread_id))
        _background_tasks.add(task)
        task.add_done_callback(_background_tasks.discard)

    async def _compress_in_background(self, conversation_id: str | UUID, thread_id: str) -> None:
        try:
            await self.compress_history(conversation_id, thread_id)
        except Exception as exc:
            logger.error(
                "Thread history compression failed",
                exc_info=True,
                thread_id=thread_id,
                error=str(exc),
            )

    async def process_thread_query(
        self,
        user_id: str,
        thread_id: str,
        query: str,
        title: str,
        article_id: Optional[str] = None,
        schedule_func: Optional[Callable[[Callable, tuple], None]] = None,
        system_prompt: str = DEFAULT_SYSTEM_PROMPT,
    ) -> dict:
        from app.api._qa_helpers import _search_articles_by_query

        conversation = await self.get_or_create_thread_conversation(
            user_id=user_id, thread_id=thread_id, title=title, article_id=article_id
        )
        await self.save_user_message(conversation.id, thread_id, query)
        if is_greeting(query):
            await self.save_assistant_message(conversation.id, thread_id, _GREETING_REPLY)
            return {
                "conversation_id": str(conversation.id),
                "answer": _GREETING_REPLY,
                "articles": [],
            }

        outcome = await _search_articles_by_query(query, user_id=user_id)
        articles = outcome.articles
        payload = await self.build_prompt_payload(conversation.id, thread_id, articles)
        answer = await self.llm_service.generate_thread_answer(
            system_prompt=system_prompt,
            summary=payload["summary"],
            rag_context=payload["rag_context"],
            recent_messages=payload["recent_messages"],
            user_query=query,
        )
        await self.save_assistant_message(conversation.id, thread_id, answer)
        # Compression is housekeeping: it must never cost the user their answer.
        try:
            await self.maybe_schedule_compression(
                conversation_id=conversation.id,
                thread_id=thread_id,
                schedule_func=schedule_func,
            )
        except Exception as exc:
            logger.error(
                "Failed to schedule thread history compression",
                exc_info=True,
                thread_id=thread_id,
                error=str(exc),
            )
        return {
            "conversation_id": str(conversation.id),
            "answer": answer,
            "articles": articles,
        }
