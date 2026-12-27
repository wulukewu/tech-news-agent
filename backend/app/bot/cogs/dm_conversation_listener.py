"""
DM Conversation Listener

Handles Discord DM messages with intent detection:
- Questions → QA agent answers + stores preference signals
- Preference statements → stores to dm_conversations, no LLM call
- Other → brief reply with usage hint

Token-efficient: only questions trigger LLM calls.
Requirements: dm-conversation-memory §1, §4
"""

import asyncio
import logging
import re
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import discord
from discord.ext import commands

from app.core.ai_busy import AIBusyError
from app.qa_agent.query_routing import referred_index, referred_numbers
from app.repositories.conversation import ConversationRepository
from app.repositories.message import MessageRepository
from app.services.discovery import learning_enabled
from app.services.supabase_service import SupabaseService
from app.services.today_picks import MAX_PICKS, get_today_picks

logger = logging.getLogger(__name__)

# Keywords that indicate a question / article query
_QUESTION_PATTERNS = re.compile(
    r"[?？]|什麼|怎麼|如何|有沒有|推薦|介紹|解釋|告訴我|幫我找"
    r"|最近.*文章|有什麼.*關於|關於.*文章|哪些.*文章|找.*文章"
    r"|最新|新聞|資訊|教學|文章|新的|有哪些|哪裡|為什麼|誰|何時",
    re.IGNORECASE,
)

# Keywords that indicate preference statements (store only, no LLM)
_PREFERENCE_PATTERNS = re.compile(
    r"我喜歡|我不喜歡|我想看|我偏好|我對.*感興趣|不想看|希望多|希望少",
    re.IGNORECASE,
)

_last_hint_type: dict[str, str] = {}


def _get_smart_hint(discord_id: str, intent: str, content: str) -> str | None:
    """
    Generate a context-aware single-line hint based on user intent and content.
    Guards against repetition by storing the last shown category.
    """
    cleaned_content = content.lower().strip()

    # Determine hint category
    is_greeting = (
        cleaned_content
        in {
            "hi",
            "hello",
            "你好",
            "哈囉",
            "hey",
            "嗨",
            "你好啊",
            "您好",
        }
        or len(cleaned_content) <= 3
    )

    if is_greeting:
        category = "greeting"
        hint = "可以告訴我「我最近在研究 Rust」或「追蹤 Kubernetes 的新版本」。"
    elif intent == "preference":
        category = "preference"
        hint = "想查看或修正探索記憶，可以問「你記得我什麼？」或說「忘記 Rust」。"
    elif intent == "question":  # Search intent
        category = "search"
        hint = "💡 提示：您可以輸入 `/recommend_now` 獲取當前個人化推薦，或使用 `/reading_list` 來管理您的待讀清單！"
    else:  # General chat
        category = "chat"
        hint = "💡 提示：您可以輸入 `/news_now` 隨時瀏覽最新推薦的技術新聞喔！"

    # Avoid repetition: do not show same category hint consecutively
    if _last_hint_type.get(discord_id) == category:
        return None

    _last_hint_type[discord_id] = category
    return f"\n\n{hint}"


async def _digest_subject(
    message: discord.Message, bot: commands.Bot, service: SupabaseService, user_id: str
) -> str | None:
    """Resolve a numbered reply against the original DM, even after a restart.

    Return None for normal conversation. Never silently shift positions after
    a source is unsubscribed or substitute unrelated previous QA results.
    """
    ref = message.reference
    original: discord.Message | None
    if ref and ref.message_id:
        if isinstance(ref.resolved, discord.DeletedReferencedMessage):
            raise ValueError("The message was deleted")
        original = ref.resolved or await message.channel.fetch_message(ref.message_id)
    elif referred_numbers(message.content):
        original = await anext(message.channel.history(limit=1, before=message), None)
    else:
        return None
    if not original or getattr(original, "author", None) != bot.user:
        return None
    for row in original.components:
        for button in getattr(row, "children", []):
            url = urlsplit(getattr(button, "url", None) or "")
            # Existing Discord messages retain their original guide URLs.
            if url.path not in ("/today", "/app/today"):
                continue
            ids = parse_qs(url.query).get("digest", [])
            if not ids:
                continue
            index = referred_index(message.content, len(ids))
            if index is None or len(ids) > MAX_PICKS:
                raise ValueError("Specify a story in this message")
            article_id = str(UUID(ids[index]))
            picks = await asyncio.to_thread(
                get_today_picks, service.client, user_id, digest_ids=[article_id]
            )
            if not picks.articles:
                raise ValueError("Story unavailable")
            return article_id
    return None


class DMConversationListener(commands.Cog):
    def __init__(self, bot: commands.Bot):
        self.bot = bot
        supabase = SupabaseService()
        self._conv_repo = ConversationRepository(supabase.client)
        self._msg_repo = MessageRepository(supabase.client)

    @commands.Cog.listener()
    async def on_message(self, message: discord.Message) -> None:
        if message.author.bot:
            return
        if not isinstance(message.channel, discord.DMChannel):
            return
        if message.content.startswith("/"):
            return

        discord_id = str(message.author.id)
        content = message.content.strip()
        if not content:
            return

        supabase = SupabaseService()
        try:
            user = await supabase.get_user_by_discord_id(discord_id)
            if not user:
                return
            user_id = user["id"]
        except Exception as exc:
            logger.error("Failed to resolve user %s: %s", discord_id, exc)
            return

        try:
            article_id = await _digest_subject(message, self.bot, supabase, user_id)
        except ValueError:
            await message.reply("一次請指定這則私訊裡仍在訂閱的一篇文章，例如「第二篇怎麼用？」。", mention_author=False)
            return
        except Exception:
            logger.warning("Could not resolve the referenced recommendation")
            await message.reply("目前無法確認你指的是哪篇，請從私訊的導讀連結提問。", mention_author=False)
            return

        # Get active conversation ID or create a new one
        from uuid import uuid4

        conv_id = await self._get_active_conversation_id(user_id)
        if not conv_id:
            from app.api._qa_helpers import _create_conversation_in_db

            try:
                conv_id = await _create_conversation_in_db(
                    user_id, title="Discord DM 對話", platform="discord"
                )
            except Exception as e:
                logger.warning(f"Failed to create new conversation for Discord DM: {e}")
                conv_id = str(uuid4())

        from app.api._qa_helpers import _process_query_with_intent, _save_messages_to_db

        reply = ""
        async with message.channel.typing():
            try:
                from app.services.discovery_chat import is_memory_turn

                memory_turn = article_id is None and is_memory_turn(content)
                if article_id is None and not memory_turn:
                    await self._store_dm(supabase, user_id, content)

                # Process query using context-aware agent dispatcher
                qa_response = await _process_query_with_intent(
                    user_id, content, conv_id, platform="discord", article_id=article_id
                )
                intent = getattr(qa_response, "intent", "other")

                # Formulate reply format
                if qa_response.articles:
                    lines = [f"📚 **{qa_response.insights[0] if qa_response.insights else '相關文章'}**"]
                    for i, a in enumerate(qa_response.articles, 1):
                        title = (a.title or "")[:60]
                        url = str(a.url) if a.url else ""
                        summary = (getattr(a, "summary", getattr(a, "ai_summary", "")) or "")[:120]
                        lines.append(f"\n**{i}. {title}**")
                        if url:
                            lines.append(f"🔗 {url}")
                        if summary:
                            lines.append(f"_{summary.strip()}..._")
                    reply = "\n".join(lines)
                else:
                    reply = qa_response.insights[0] if qa_response.insights else "已處理您的查詢。"

                if not memory_turn and article_id is None:
                    reply += _get_smart_hint(discord_id, intent, content) or ""
                if len(reply) > 1950:
                    reply = reply[:1950] + ("…\n完整清單請見「今天」的探索記憶。" if memory_turn else "…")

                await message.reply(reply, mention_author=False)

                # Save history turns
                try:
                    await _save_messages_to_db(
                        conv_id, content, qa_response, platform="discord", skip_user_message=True
                    )
                except Exception as e:
                    logger.warning(f"Failed to save DM messages to DB: {e}")

            except AIBusyError as exc:
                await message.reply(exc.message, mention_author=False)
            except Exception as exc:
                logger.error("Failed to process DM conversation: %s", exc)
                reply = "抱歉，查詢時發生錯誤，請稍後再試。"
                await message.reply(reply, mention_author=False)

    async def _store_dm(self, supabase: SupabaseService, user_id: str, content: str) -> None:
        try:
            if not await asyncio.to_thread(learning_enabled, supabase.client, user_id):
                return
            supabase.client.table("dm_conversations").insert(
                {"user_id": user_id, "content": content}
            ).execute()
        except Exception as exc:
            logger.error("Failed to store DM conversation: %s", exc)

    async def _get_active_conversation_id(self, user_id: str) -> str | None:
        """Find the most recent discord conversation for this user."""
        try:
            from app.repositories.conversation import ConversationFilters

            convs = await self._conv_repo.list_conversations(
                user_id=user_id,
                filters=ConversationFilters(limit=1, offset=0, platform="discord"),
            )
            if convs:
                return str(convs[0].id)
        except Exception as exc:
            logger.warning("Could not fetch active conversation: %s", exc)
        return None

    async def _save_assistant_message(self, user_id: str, content: str) -> None:
        """Save bot reply as assistant message so it appears in web chat."""
        conv_id = await self._get_active_conversation_id(user_id)
        if not conv_id:
            return
        try:
            await self._msg_repo.add_message(
                conversation_id=conv_id,
                role="assistant",
                content=content,
                platform="discord",
            )
        except Exception as exc:
            logger.warning("Failed to save assistant message: %s", exc)


async def setup(bot: commands.Bot) -> None:
    from app.core.config import settings

    if getattr(settings, "enable_dm_listener", True):
        await bot.add_cog(DMConversationListener(bot))
    else:
        logger.info("DM conversation listener disabled via ENABLE_DM_LISTENER=false")
