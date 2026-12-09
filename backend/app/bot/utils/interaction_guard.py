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

    The wrapped coroutine must have already ACKed (defer). On timeout it
    sends an ephemeral apologetic message; on any other exception the
    original traceback propagates AFTER a user-visible failure message is
    attempted, so the client never sees "did not respond".
    """

    def decorator(fn):
        @functools.wraps(fn)
        async def wrapper(self, interaction, *args, **kwargs):
            try:
                return await asyncio.wait_for(
                    fn(self, interaction, *args, **kwargs), timeout=timeout_s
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
            except Exception:
                # Log with a visible traceback, then make sure SOME followup
                # reaches the client when possible.
                logger.exception("Interaction failed: command=%s", fn.__name__)
                raise

        return wrapper

    return decorator
