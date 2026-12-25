"""
Article Analyzer

Extracts themes, technologies, and topics from individual articles using LLM.
Requirements: 1.2, 1.3, 1.4, 10.1, 10.2
"""

import json
import logging
from typing import Any

from openai import AsyncOpenAI, RateLimitError

from app.core.config import settings
from app.core.groq_client import groq_http_client
from app.core.groq_pacing import background_pacer
from app.core.model_config import fast_model

logger = logging.getLogger(__name__)

ANALYZE_MODEL = fast_model()

# Give up on the LLM after this many rate limits in a row (quota exhausted).
MAX_CONSECUTIVE_RATE_LIMITS = 3

_EMPTY_ANALYSIS: dict[str, Any] = {
    "themes": [],
    "technologies": [],
    "domain": "other",
    "keywords": [],
}

SYSTEM_PROMPT = """You are a technical article analyzer. Extract structured information from article titles and summaries.
Return ONLY valid JSON with this exact structure:
{
  "themes": ["theme1", "theme2"],
  "technologies": ["tech1", "tech2"],
  "domain": "frontend|backend|devops|ai_ml|security|mobile|database|cloud|other",
  "keywords": ["kw1", "kw2", "kw3"]
}
Normalize all output to English. Keep arrays concise (max 5 items each)."""


class ArticleAnalyzer:
    """Extracts themes and topics from articles using LLM."""

    def __init__(self):
        self.client = AsyncOpenAI(
            base_url="https://api.groq.com/openai/v1",
            api_key=settings.groq_api_key,
            timeout=30,
            http_client=groq_http_client(),
        )
        # The weekly job runs once per user over the same articles.
        self._analysis_cache: dict[str, dict[str, Any]] = {}

    async def analyze_article(self, article: dict[str, Any]) -> dict[str, Any]:
        """
        Analyze a single article and extract themes/technologies.

        Returns the article dict enriched with 'themes', 'technologies',
        'domain', and 'keywords' fields.
        """
        title = article.get("title", "")
        summary = article.get("ai_summary", "")
        content = f"Title: {title}\nSummary: {summary}"
        article_id = article.get("id")

        if article_id in self._analysis_cache:
            return {**article, **self._analysis_cache[article_id]}

        await background_pacer.wait()
        try:
            response = await self.client.chat.completions.create(
                model=ANALYZE_MODEL,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": content},
                ],
                max_tokens=200,
                temperature=0.1,
            )
            raw = response.choices[0].message.content or "{}"
            # Strip markdown code fences if present
            raw = raw.strip()
            if raw.startswith("```"):
                raw = raw.split("```")[1]
                if raw.startswith("json"):
                    raw = raw[4:]
            data = json.loads(raw)
        except RateLimitError:
            raise
        except Exception as exc:
            logger.warning("Failed to analyze article '%s': %s", title, exc)
            return {**article, **_EMPTY_ANALYSIS}

        analysis = {
            "themes": data.get("themes", []),
            "technologies": data.get("technologies", []),
            "domain": data.get("domain", "other"),
            "keywords": data.get("keywords", []),
        }
        if article_id:
            self._analysis_cache[article_id] = analysis
        return {**article, **analysis}

    async def analyze_articles(self, articles: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Analyze articles one at a time, paced to leave Groq quota for live questions.

        Rate-limited articles get empty themes so the generator's keyword
        fallback covers them.
        """
        results: list[dict[str, Any]] = []
        consecutive_rate_limits = 0

        for article in articles:
            if consecutive_rate_limits >= MAX_CONSECUTIVE_RATE_LIMITS:
                results.append({**article, **_EMPTY_ANALYSIS})
                continue
            try:
                results.append(await self.analyze_article(article))
                consecutive_rate_limits = 0
            except RateLimitError as exc:
                consecutive_rate_limits += 1
                logger.warning("Rate limited while analyzing '%s': %s", article.get("title"), exc)
                results.append({**article, **_EMPTY_ANALYSIS})
                if consecutive_rate_limits == MAX_CONSECUTIVE_RATE_LIMITS:
                    logger.warning("Groq quota exhausted; using keyword fallback for the rest")
        return results
