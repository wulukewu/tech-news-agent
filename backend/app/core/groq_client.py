"""Spread Groq calls over the models we may use, within the free plan.

The free plan counts each model separately: 100 requests a day, 10 requests and
8000 tokens a minute. A model that answers "rate limited" is skipped until its
limit resets and the next one is tried, so one busy model no longer stops
everything. Background jobs also leave a share of each model for people asking
questions.

This sits below the OpenAI client as an HTTP transport, so callers keep naming
the model they prefer and need no changes.
"""

import asyncio
import json
import time

import httpx
from openai import DefaultAsyncHttpxClient

from app.core.groq_pacing import is_background
from app.core.logger import get_logger

logger = get_logger(__name__)

FALLBACK_MODELS = ("qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b")
DAILY_REQUESTS = 100
SECONDS_PER_REQUEST = 86_400 / DAILY_REQUESTS  # the allowance refills steadily
RESERVED_FOR_PEOPLE = 40

# Rate limited, too large for this model's limit, model removed, or overloaded.
_TRY_NEXT_MODEL = {404, 413, 429, 498, 500, 502, 503}
_REASONING_TOKENS = 400


class GroqBudget:
    """What we know about each model's limits, learned from response headers."""

    def __init__(self) -> None:
        self._blocked_until: dict[str, float] = {}
        self._remaining: dict[str, tuple[float, float]] = {}  # model -> (requests, seen at)

    def remaining(self, model: str) -> float:
        if model not in self._remaining:
            return DAILY_REQUESTS
        requests, seen_at = self._remaining[model]
        refilled = (time.monotonic() - seen_at) / SECONDS_PER_REQUEST
        return min(DAILY_REQUESTS, requests + refilled)

    def usable(self, preferred: str, background: bool) -> list[str]:
        models = [preferred, *(m for m in FALLBACK_MODELS if m != preferred)]
        now = time.monotonic()
        return [
            m
            for m in models
            if self._blocked_until.get(m, 0) <= now
            and (not background or self.remaining(m) > RESERVED_FOR_PEOPLE)
        ]

    def record(self, model: str, response: httpx.Response) -> None:
        left = response.headers.get("x-ratelimit-remaining-requests")
        if left is not None and left.isdigit():
            self._remaining[model] = (int(left), time.monotonic())
        if response.status_code == 429:
            self._blocked_until[model] = time.monotonic() + _retry_after(response)

    def wait_seconds(self) -> int:
        """Seconds until some model answers again; 0 when one is free now."""
        now = time.monotonic()
        waits = [self._blocked_until.get(m, 0) - now for m in FALLBACK_MODELS]
        return max(0, round(min(waits)))


def _retry_after(response: httpx.Response) -> float:
    try:
        return max(1.0, float(response.headers.get("retry-after", "")))
    except ValueError:
        return 30.0


groq_budget = GroqBudget()


def _with_model(request: httpx.Request, body: dict, model: str) -> httpx.Request:
    body = {**body, "model": model}
    if model.startswith("openai/gpt-oss"):
        # These models think first, and the thinking counts as output.
        body.setdefault("reasoning_effort", "low")
        if body.get("max_tokens"):
            body["max_tokens"] += _REASONING_TOKENS
    headers = {
        k: v for k, v in request.headers.items() if k.lower() not in ("content-length", "host")
    }
    return httpx.Request(
        request.method,
        request.url,
        headers=headers,
        content=json.dumps(body).encode(),
        extensions=request.extensions,
    )


class GroqTransport(httpx.AsyncBaseTransport):
    def __init__(
        self, inner: httpx.AsyncBaseTransport | None = None, budget: GroqBudget | None = None
    ) -> None:
        self._inner = inner or httpx.AsyncHTTPTransport()
        self._budget = budget or groq_budget

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if not request.url.path.endswith("/chat/completions"):
            return await self._inner.handle_async_request(request)

        body = json.loads(await request.aread())
        preferred = body["model"]
        failed: httpx.Response | None = None
        for model in self._budget.usable(preferred, is_background()):
            response = await self._inner.handle_async_request(_with_model(request, body, model))
            self._budget.record(model, response)
            # gpt-oss sometimes breaks its own JSON mode, which Groq reports as a 400.
            broken_json = response.status_code == 400 and "response_format" in body
            if response.status_code not in _TRY_NEXT_MODEL and not broken_json:
                if model != preferred:
                    logger.info("Groq fallback model answered", preferred=preferred, model=model)
                return response
            logger.warning("Groq model unavailable", model=model, status=response.status_code)
            if failed is not None:
                await failed.aclose()
            failed = response
        return failed or self._all_busy(request)

    def _all_busy(self, request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            429,
            headers={
                "retry-after": str(max(1, self._budget.wait_seconds())),
                "x-should-retry": "false",  # read by the OpenAI client
            },
            json={"error": {"message": "Every Groq model is at its limit", "type": "requests"}},
            request=request,
        )

    async def aclose(self) -> None:
        await self._inner.aclose()


class _GroqHttpClient(DefaultAsyncHttpxClient):
    """Closes itself when dropped, as the OpenAI client's default one does."""

    def __del__(self) -> None:
        if self.is_closed:
            return
        try:
            asyncio.get_running_loop().create_task(self.aclose())
        except Exception:  # no running loop: the process is shutting down
            pass


def groq_http_client() -> httpx.AsyncClient:
    return _GroqHttpClient(transport=GroqTransport())
