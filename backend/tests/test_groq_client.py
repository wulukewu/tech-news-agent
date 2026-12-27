"""One busy model must not stop every AI feature."""

import json

import httpx
import pytest

from app.core import groq_pacing
from app.core.groq_client import FALLBACK_MODELS, RESERVED_FOR_PEOPLE, GroqBudget, GroqTransport

QWEN, GPT_120B, GPT_20B = FALLBACK_MODELS
URL = "https://api.groq.com/openai/v1/chat/completions"


class FakeGroq(httpx.AsyncBaseTransport):
    """Answers with the response listed for each model, 200 by default."""

    def __init__(self, **responses):
        self.responses = responses
        self.bodies = []

    async def handle_async_request(self, request):
        body = json.loads(await request.aread())
        self.bodies.append(body)
        status, headers = self.responses.get(body["model"], (200, {}))
        return httpx.Response(status, headers=headers, json={"model": body["model"]})

    @property
    def models(self):
        return [body["model"] for body in self.bodies]


async def ask(groq, budget, **body):
    async with httpx.AsyncClient(transport=GroqTransport(groq, budget)) as client:
        return await client.post(URL, json={"model": QWEN, "max_tokens": 500, **body})


@pytest.mark.asyncio
async def test_next_model_answers_when_the_preferred_one_is_limited():
    groq, budget = FakeGroq(**{QWEN: (429, {"retry-after": "600"})}), GroqBudget()

    response = await ask(groq, budget)

    assert response.json()["model"] == GPT_120B
    # The limited model is left alone until it resets.
    await ask(groq, budget)
    assert groq.models == [QWEN, GPT_120B, GPT_120B]


@pytest.mark.asyncio
async def test_thinking_models_get_room_for_their_thinking():
    groq = FakeGroq(**{QWEN: (429, {})})
    await ask(groq, GroqBudget())
    assert "reasoning_effort" not in groq.bodies[0]
    assert groq.bodies[1]["reasoning_effort"] == "low"
    assert groq.bodies[1]["max_tokens"] > 500


@pytest.mark.asyncio
async def test_broken_json_mode_tries_another_model_but_bad_requests_do_not():
    groq = FakeGroq(**{QWEN: (400, {})})
    assert (await ask(groq, GroqBudget(), response_format={"type": "json_object"})).is_success
    assert (await ask(groq, GroqBudget())).status_code == 400


@pytest.mark.asyncio
async def test_all_models_limited_says_when_to_come_back():
    limits = {QWEN: "900", GPT_120B: "300", GPT_20B: "700"}
    groq = FakeGroq(**{m: (429, {"retry-after": s}) for m, s in limits.items()})
    budget = GroqBudget()
    await ask(groq, budget)

    response = await ask(groq, budget)

    assert response.status_code == 429
    assert response.headers["x-should-retry"] == "false"
    assert len(groq.models) == 3  # the second question cost nothing
    assert 295 <= budget.wait_seconds() <= 300


@pytest.mark.asyncio
async def test_background_work_leaves_requests_for_people():
    left = {"x-ratelimit-remaining-requests": str(RESERVED_FOR_PEOPLE - 1)}
    groq, budget = FakeGroq(**{QWEN: (200, left)}), GroqBudget()
    await ask(groq, budget)

    assert QWEN not in budget.usable(QWEN, background=True)
    assert budget.usable(QWEN, background=False)[0] == QWEN


@pytest.mark.asyncio
async def test_batch_jobs_are_marked_as_background():
    token = groq_pacing._background.set(False)
    try:
        await groq_pacing.BackgroundPacer(min_interval_s=0).wait()
        assert groq_pacing.is_background()
    finally:
        groq_pacing._background.reset(token)
