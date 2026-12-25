import asyncio
import time

import pytest

from app.core.groq_pacing import BackgroundPacer


@pytest.mark.asyncio
async def test_background_calls_are_spaced():
    pacer = BackgroundPacer(min_interval_s=0.05, yield_after_interactive_s=0)
    start = time.monotonic()
    await asyncio.gather(*(pacer.wait() for _ in range(3)))
    assert time.monotonic() - start >= 0.1


@pytest.mark.asyncio
async def test_background_yields_to_question_arriving_while_waiting():
    pacer = BackgroundPacer(min_interval_s=0.05, yield_after_interactive_s=0.1)
    await pacer.wait()
    waiting = asyncio.create_task(pacer.wait())
    await asyncio.sleep(0.03)
    asked_at = time.monotonic()
    pacer.note_interactive()
    await waiting
    assert time.monotonic() - asked_at >= 0.1
