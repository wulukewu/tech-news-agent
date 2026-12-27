"""Handle feedback from a delivered digest even after the bot restarts."""

import asyncio
import logging
from typing import Any, cast
from uuid import UUID

import discord

from app.services.discovery import LearningPaused, Reaction, react
from app.services.supabase_service import SupabaseService

logger = logging.getLogger(__name__)


async def handle_feedback(interaction: discord.Interaction) -> None:
    await interaction.response.defer(ephemeral=True)
    try:
        service = SupabaseService()
        user = await service.get_user_by_discord_id(str(interaction.user.id))
        data: dict[str, Any] = dict(interaction.data or {})
        [value] = data.get("values", [])
        reaction, article_id = value.split(":", 1)
        if user and reaction in ("more", "less", "skip"):
            saved = await asyncio.to_thread(
                react, service.client, str(user["id"]), UUID(article_id), cast(Reaction, reaction)
            )
            if saved:
                label = {"more": "多看這類", "less": "少看這類", "skip": "已知道"}[reaction]
                await interaction.followup.send(f"已記下「{label}」，可在「今天」的探索記憶撤銷。", ephemeral=True)
                return
    except LearningPaused:
        await interaction.followup.send("你已關閉偏好學習，仍可選「已知道」略過這則消息。", ephemeral=True)
        return
    except Exception:
        logger.warning("Could not process digest feedback")
    await interaction.followup.send("無法儲存，請到「今天」再試一次。", ephemeral=True)
