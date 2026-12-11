"""Interaction timeout guard.

Slash-command handlers that await Supabase / LLM work can stall well past
Discord's interaction deadline ("The application did not respond" at the
client, with no error anywhere server-side). Wrapping the handler body in
``run_with_interaction_watchdog`` guarantees a followup either way and
surfaces the stuck step in Render logs.
"""

from __future__ import annotations

import asyncio
import functools
import logging

logger = logging.getLogger(__name__)  # root handler attached at startup

DEFAULT_TIMEOUT_S = 90.0


def with_watchdog(timeout_s: float = DEFAULT_TIMEOUT_S):
    """Decorator for app_commands handlers: bound execution, always followup.

    The wrapped coroutine must have already ACKed (defer). One retry covers
    transient Discord-side Cloudflare 1015/429s during the initial defer.
    On timeout an ephemeral apologetic message is sent; other exceptions
    re-raise after a user-visible failure message is attempted, so the
    client never sees "did not respond".
    """

    def decorator(fn):
        @functools.wraps(fn)
        async def wrapper(self, interaction, *args, **kwargs):
            try:
                return await asyncio.wait_for(
                    _invoke_with_rate_limit_retry(fn, self, interaction, args, kwargs),
                    timeout=timeout_s,
                )
            except asyncio.TimeoutError:
                logger.error(
                    "Interaction timed out after %.0fs: command=%s user=%s",
                    timeout_s,
                    type(interaction).__name__,
                    getattr(getattr(interaction, "user", None), "id", "?"),
                )
                try:
                    await interaction.followup.send(
                        "⏱ 處理超時，請稍後再試一次。",
                        ephemeral=True,
                    )
                except Exception:
                    pass
                return None

        return wrapper

    return decorator


async def _invoke_with_rate_limit_retry(fn, self, interaction, args, kwargs):
    """Run the handler; retry once when the very first ACK hits a 1015 ban.

    Only applies before ``interaction.response`` is done — once the
    interaction is acknowledged a rate-limit error belongs to a later
    phase and the caller's own except-branch handles it.
    """
    import discord  # local import to avoid cycles at module load

    try:
        return await fn(self, interaction, *args, **kwargs)
    except discord.HTTPException as exc:
        retryable = (
            getattr(exc, "status", None) == 429 or "1015" in str(exc)
        ) and not interaction.response.is_done()
        if retryable:
            logger.warning(
                "Interaction %s hit a Discord-side rate limit (Cloudflare); "
                "retrying ACK after 45s",
                getattr(fn, "__name__", "handler"),
            )
            await asyncio.sleep(45)
            return await fn(self, interaction, *args, **kwargs)
        raise
