"""
DM 通知服務

負責發送 DM 通知給啟用通知的使用者。
"""

import asyncio
import logging
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import discord

from app.core.config import settings
from app.core.exceptions import SupabaseServiceError
from app.schemas.article import ArticleSchema
from app.services.stack_service import StackAlert, StackItem, describe, get_stack, urgent
from app.services.supabase_service import SupabaseService
from app.services.today_picks import TodayPick, TodayPicks, get_today_picks

logger = logging.getLogger(__name__)


class DigestActionsView(discord.ui.View):
    """View with dropdown selects for daily/weekly technical article digests."""

    def __init__(
        self,
        articles: list[ArticleSchema],
        supabase_service: SupabaseService = None,
        llm_service=None,
    ):
        super().__init__(timeout=None)

        # Row 0: Read Later select
        from app.bot.cogs.interactions import ReadLaterSelect

        read_later_select = ReadLaterSelect(articles, supabase_service)
        read_later_select.row = 0
        self.add_item(read_later_select)

        # Row 1: Mark Read select
        from app.bot.cogs.interactions import MarkReadSelect

        mark_read_select = MarkReadSelect(articles, supabase_service)
        mark_read_select.row = 1
        self.add_item(mark_read_select)

        # Row 2: Deep Dive select
        from app.bot.cogs.interactions import DeepDiveSelect

        deep_dive_select = DeepDiveSelect(articles, llm_service, supabase_service)
        deep_dive_select.row = 2
        self.add_item(deep_dive_select)


# How far back each digest looks, in days
DIGEST_WINDOWS = {"daily": (2, 4), "weekly": (7,), "monthly": (30,)}
MAX_ALERTS = 6
_DIGEST_TITLES = {"daily": "今天重點", "weekly": "本週重點", "monthly": "本月重點"}
# The depth setting has four levels, articles have five
_MIN_DEPTH = {"basic": 1, "intermediate": 3, "advanced": 4, "expert": 5}


def _digest_settings(client: Any, user_id: str) -> tuple[str, int]:
    """How often this user wants a digest, and the lowest article depth to include."""
    rows = (
        client.table("user_notification_preferences")
        .select("frequency, tech_depth_enabled, tech_depth_threshold")
        .eq("user_id", user_id)
        .execute()
    ).data
    if not rows:
        return "weekly", 1
    row = rows[0]
    depth = _MIN_DEPTH.get(row.get("tech_depth_threshold"), 1) if row["tech_depth_enabled"] else 1
    return row["frequency"], depth


def _point(pick: TodayPick) -> str:
    """The one thing to know about an article."""
    verdict = (pick.reading_guide or {}).get("verdict")
    text = verdict or pick.actionable_takeaway or pick.ai_summary or ""
    return text if len(text) <= 120 else text[:119] + "…"


def _why(pick: TodayPick) -> str | None:
    if pick.reason and pick.reason.kind == "stack":
        return f"你在用 {pick.reason.value}"
    if pick.reason and pick.reason.kind == "goal":
        return f"和你的學習目標「{pick.reason.value}」有關"
    if pick.reason and pick.reason.kind == "saved":
        return f"你存過 {pick.reason.count} 篇這類文章"
    audience = (pick.reading_guide or {}).get("audience")
    return f"適合：{audience}" if audience else None


def digest_embed(
    picks: TodayPicks, frequency: str, stack: Sequence[tuple[StackItem, StackAlert]] = ()
) -> discord.Embed:
    """Readable without opening anything: what changed in the user's own technologies,
    then what each article says and why it was picked."""
    blocks = []
    if stack:
        lines = [f"- {describe(item, alert)}" for item, alert in stack[:MAX_ALERTS]]
        blocks.append("**影響你在用的技術**\n" + "\n".join(lines))
    for number, pick in enumerate(picks.articles, start=1):
        title = discord.utils.escape_markdown(pick.title[:150]).replace("[", "(").replace("]", ")")
        lines = [f"**{number}. [{title}]({pick.url})**", _point(pick)]
        if why := _why(pick):
            lines.append(f"-# {why}")
        blocks.append("\n".join(line for line in lines if line))
    embed = discord.Embed(
        title=_DIGEST_TITLES.get(frequency, "技術文章重點"),
        description="\n\n".join(blocks)[:4096],
        color=discord.Color.green(),
    )
    if picks.articles:
        embed.set_footer(text=f"從 {picks.total} 篇新文章挑出 {len(picks.articles)} 篇")
    return embed


class DMNotificationService:
    """DM 通知服務"""

    def __init__(self, bot: discord.Client):
        """初始化 DM 通知服務

        Args:
            bot: Discord bot 實例
        """
        self.bot = bot

    async def send_weekly_digest_to_all_users(self) -> dict:
        """發送每週文章摘要給所有啟用 DM 通知的使用者

        Returns:
            統計資訊字典：
            - total_users: 總使用者數
            - successful: 成功發送數
            - failed: 失敗數
            - disabled: 未啟用通知數
        """
        logger.info("Starting weekly digest DM notification to all users")

        stats = {"total_users": 0, "successful": 0, "failed": 0, "disabled": 0}

        try:
            # 查詢所有啟用 DM 通知的使用者
            supabase = SupabaseService()
            discord_ids = await supabase.get_users_with_dm_enabled()

            stats["total_users"] = len(discord_ids)

            if not discord_ids:
                logger.info("No users with DM notifications enabled")
                return stats

            logger.info(f"Found {len(discord_ids)} users with DM notifications enabled")

            # 對每個使用者發送個人化的文章摘要
            for discord_id in discord_ids:
                try:
                    success = await self.send_personalized_digest(discord_id)
                    if success:
                        stats["successful"] += 1
                    else:
                        stats["failed"] += 1
                except Exception as e:
                    logger.error(f"Failed to send digest to user {discord_id}: {e}", exc_info=True)
                    stats["failed"] += 1

            logger.info(
                f"Weekly digest DM notification completed: "
                f"{stats['successful']} successful, {stats['failed']} failed"
            )

            return stats

        except SupabaseServiceError as e:
            logger.error(f"Failed to fetch users with DM enabled: {e}", exc_info=True)
            return stats
        except Exception as e:
            logger.error(f"Unexpected error in send_weekly_digest_to_all_users: {e}", exc_info=True)
            return stats

    async def send_personalized_digest(self, discord_id: str) -> bool:
        """Send one user the same picks as the Today page, minus what was sent before.

        Returns False only when something went wrong; having nothing new is fine.
        """
        if not discord_id.isdigit():
            logger.warning(f"Invalid discord_id format: {discord_id}, skipping")
            return False
        try:
            user = await self.bot.fetch_user(int(discord_id))
            if not user:
                logger.warning(f"User {discord_id} not found")
                return False

            supabase = SupabaseService()
            user_id = await supabase.get_or_create_user(discord_id)
            frequency, min_depth = await asyncio.to_thread(
                _digest_settings, supabase.client, str(user_id)
            )
            picks = await asyncio.to_thread(
                get_today_picks,
                supabase.client,
                str(user_id),
                windows=DIGEST_WINDOWS.get(frequency, (7,)),
                for_digest=True,
                min_depth=min_depth,
            )
            # A daily message only repeats old news, such as support that ended, on Mondays.
            today = datetime.now(UTC).date()
            fresh_only = frequency == "daily" and today.weekday() != 0
            stack = urgent(
                await get_stack(supabase.client, str(user_id)),
                since=today - timedelta(days=1) if fresh_only else None,
            )
            if not picks.articles and not stack:
                logger.info(f"No articles found for user {discord_id}, skipping DM")
                return True

            articles = [
                ArticleSchema(
                    id=pick.id,
                    title=pick.title,
                    url=pick.url,
                    feed_id=pick.feed_id,
                    feed_name=pick.feed_name,
                    category=pick.category,
                    tinkering_index=pick.tinkering_index,
                    ai_summary=pick.ai_summary,
                )
                for pick in picks.articles
            ]
            view = (
                DigestActionsView(articles, supabase_service=supabase)
                if articles
                else discord.ui.View(timeout=None)
            )
            view.add_item(
                discord.ui.Button(
                    label="在網站看導讀",
                    url=f"{settings.frontend_url.rstrip('/')}/app/today",
                    row=3,
                )
            )
            try:
                await user.send(embed=digest_embed(picks, frequency, stack), view=view)
            except discord.HTTPException as e:
                logger.warning(f"Cannot send DM to user {discord_id}: {e}")
                await self._record(user_id, len(articles), error=str(e))
                return False
            await self._record(user_id, len(articles))
            try:
                await supabase.record_sent_articles(
                    discord_id, [str(article.id) for article in articles], frequency
                )
            except Exception as e:
                logger.error(f"Failed to record sent articles for {discord_id}: {e}", exc_info=True)
            logger.info(f"Successfully sent digest DM to user {discord_id}")
            return True
        except Exception as e:
            logger.error(f"Failed to send digest to user {discord_id}: {e}", exc_info=True)
            return False

    @staticmethod
    async def _record(user_id: UUID, count: int, error: str | None = None) -> None:
        from app.services.notification_history_service import (
            NotificationChannel,
            NotificationHistoryService,
            NotificationStatus,
        )

        status = NotificationStatus.FAILED if error else NotificationStatus.SENT
        try:
            await NotificationHistoryService().record_notification(
                user_id=user_id,
                channel=NotificationChannel.DISCORD.value,
                status=status.value,
                content=f"Digest with {count} articles",
                feed_source="weekly_digest",
                error_message=error,
            )
        except Exception as e:
            logger.error(f"Failed to record notification history: {e}")

    async def send_test_dm(self, discord_id: str) -> bool:
        """發送測試 DM（用於測試 DM 功能）

        Args:
            discord_id: Discord 使用者 ID

        Returns:
            是否成功發送
        """
        try:
            # 驗證 discord_id 是否為有效的數字
            if not discord_id.isdigit():
                logger.warning(f"Invalid discord_id format: {discord_id}, skipping")
                return False

            user = await self.bot.fetch_user(int(discord_id))
            if not user:
                logger.warning(f"User {discord_id} not found")
                return False

            embed = discord.Embed(
                title="✅ DM 通知測試",
                description="如果你看到這則訊息，代表 DM 通知功能正常運作！",
                color=discord.Color.green(),
            )
            embed.add_field(
                name="📬 你將會收到",
                value="• 每週新文章推薦\n• 訂閱來源的最新內容\n• 個人化的閱讀建議",
                inline=False,
            )
            embed.set_footer(text="使用 /notifications 來管理通知設定")

            await user.send(embed=embed)
            logger.info(f"Successfully sent test DM to user {discord_id}")
            return True

        except discord.Forbidden:
            logger.warning(f"Cannot send DM to user {discord_id}: DMs disabled or bot blocked")
            return False
        except Exception as e:
            logger.error(f"Failed to send test DM to user {discord_id}: {e}", exc_info=True)
            return False
