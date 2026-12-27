"""On-demand event recommendations with the same actions as automatic digests."""

import logging

import discord
from discord.ext import commands

from app.services.discovery_delivery import reserve
from app.services.dm_notification_service import digest_view
from app.services.supabase_service import SupabaseService
from app.services.today_picks import MAX_PICKS
from app.tasks.proactive_recommendation import (
    _collect_delivered_article_ids,
    _record_event_deliveries,
)

logger = logging.getLogger(__name__)


def _event_embed(item: dict, number: int, linked: list[str]) -> discord.Embed:
    """Leave room for all five embeds within Discord's 6,000-character message limit."""
    pick = item["pick"]
    article = item["article"]
    point = (pick.reading_guide or {}).get("verdict") or pick.actionable_takeaway or pick.ai_summary
    embed = discord.Embed(
        title=f"{number}. {pick.title}"[:215],
        url=str(pick.url),
        description=f"{(point or '')[:250]}\n{item['reason'][:180]}",
        color=discord.Color.blurple(),
    )
    links: list[str] = []
    for source in article.get("sources") or []:
        if not source.get("url") or source["url"] == article["url"]:
            continue
        name = discord.utils.escape_markdown(source.get("feed_name") or "另一來源")
        line = f"[{name[:50]}]({source['url']})"
        if len("\n".join([*links, line])) <= 390:
            links.append(line)
            linked.append(source["article_id"])
    if links:
        embed.add_field(name="同事件其他來源", value="\n".join(links), inline=False)
    score = article.get("event_score")
    footer = f" · 事件評分 {score:.2f}" if isinstance(score, (int, float)) else ""
    embed.set_footer(text=f"{pick.category[:75]}{footer}")
    return embed


async def send_proactive_dm(
    bot: discord.Client,
    discord_id: str,
    articles_with_reasons: list[dict],
    supabase: SupabaseService | None = None,
) -> bool | None:
    """One Discord request, so a partial send never records an unseen event."""
    if not discord_id.isdigit():
        logger.warning("Skipping user with non-Discord ID %s", discord_id)
        return False
    if not articles_with_reasons:
        return None
    service = supabase or SupabaseService()
    user_id = articles_with_reasons[0]["user_id"]
    items = articles_with_reasons[:MAX_PICKS]
    stories = {
        str(item["pick"].id): [*item["pick"].related_ids, *_collect_delivered_article_ids([item])]
        for item in items
    }
    linked: list[str] = []
    try:
        user = await bot.fetch_user(int(discord_id))
        async with reserve(service.client, user_id, "manual", stories) as won:
            if not won:
                return None
            selected = [item for item in items if str(item["pick"].id) in won]
            await user.send(
                "個人化推薦。回覆這則私訊並指定篇數即可提問。",
                embeds=[_event_embed(item, i, linked) for i, item in enumerate(selected, 1)],
                view=digest_view(
                    [item["pick"] for item in selected],
                    service,
                    learning_enabled=selected[0].get("learning_enabled", True),
                ),
            )
        await _record_event_deliveries(service, user_id, list(dict.fromkeys(linked)))
        return True
    except discord.HTTPException as exc:
        logger.error("HTTP error sending DM to %s: %s", discord_id, exc)
        return False


class ProactiveDMCog(commands.Cog):
    """Cog placeholder — actual sending is done via send_proactive_dm()."""

    def __init__(self, bot: commands.Bot):
        self.bot = bot


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(ProactiveDMCog(bot))
