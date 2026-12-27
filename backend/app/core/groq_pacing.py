"""Keep background LLM work from starving people who are waiting for an answer.

The Groq plan allows 10 requests and 1000 output tokens per minute per model,
shared by every feature (daily limits are handled in ``groq_client``). Batch jobs call ``background_pacer.wait()`` before
each request; interactive paths call ``note_interactive()``.
"""

import asyncio
import time
from contextvars import ContextVar

_background: ContextVar[bool] = ContextVar("groq_background", default=False)


def mark_background() -> None:
    """Calls made from here on, in this task, give way to people waiting for an answer."""
    _background.set(True)


def is_background() -> bool:
    return _background.get()


class BackgroundPacer:
    def __init__(self, min_interval_s: float = 15.0, yield_after_interactive_s: float = 30.0):
        self.min_interval_s = min_interval_s
        self.yield_after_interactive_s = yield_after_interactive_s
        self._last_background = float("-inf")
        self._last_interactive = float("-inf")
        self._lock = asyncio.Lock()

    def note_interactive(self) -> None:
        self._last_interactive = time.monotonic()

    async def wait(self) -> None:
        mark_background()
        async with self._lock:
            # Re-check after sleeping: a question may have arrived meanwhile.
            while True:
                ready_at = max(
                    self._last_background + self.min_interval_s,
                    self._last_interactive + self.yield_after_interactive_s,
                )
                delay = ready_at - time.monotonic()
                if delay <= 0:
                    break
                await asyncio.sleep(delay)
            self._last_background = time.monotonic()


background_pacer = BackgroundPacer()
