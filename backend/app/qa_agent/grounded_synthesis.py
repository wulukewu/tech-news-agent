"""Grounded answer synthesis for the QA search action (feat: citation answer).

Closes the gap where the search action returned raw retrieval results without
any RAG synthesis step: the LLM never saw article content, so the assistant
could only point at article cards instead of actually answering the question.

Contract:
    * ``build_grounded_prompt``      -> pure prompt builder ([n] numbering must
      match the position of each article in the list returned to the frontend,
      because chat citations render as anchors to the n-th article card).
    * ``synthesize_grounded_answer`` -> returns the synthesized answer text or
      ``None`` when synthesis is impossible/unavailable; callers must keep a
      non-synthesized fallback path so a broken LLM never empties the response.
"""

from __future__ import annotations

import logging
import re
from typing import Any, List, Optional, Tuple

from app.core.groq_pacing import background_pacer
from app.core.model_config import smart_model

logger = logging.getLogger(__name__)

MAX_ARTICLES_IN_PROMPT = 5  # matches the top-k of _search_articles_by_query
SUMMARY_CHARS_PER_ARTICLE = 400

_SYSTEM_PROMPT = (
    "你是一位嚴謹的技術問答助理。你只能依據使用者問題下方列出的【參考文章】內容回答。\n"
    "規則：\n"
    "1. 只使用參考文章中的資訊回答，不得混入外部知識、推測或記憶中的資料。\n"
    "2. 敘述到某篇文章的內容時，必須在句尾以 [1]、[2] 標記引用來源；編號對應下方"
    "參考文章清單的序號（[1] 是第一篇）。\n"
    "3. 若參考文章不足以完整回答問題，直接說明「索引中的文章不足以回答」（可指出缺少哪部分），"
    "不要編造內容填補。\n"
    "4. 回答語言必須跟隨使用者問題的語言（繁體中文問題用繁體中文回答，英文問題用英文回答）。\n"
    "5. 簡潔有條理，以一到三個短段落或條列呈現，總長度不超過約 250 字；不需要打招呼或重複問題。"
)

_CITATION_RE = re.compile(r"\[\d{1,2}\]")


def _as_mapping(article: Any) -> dict:
    """Accept both ArticleSummaryResponse instances and raw dicts."""
    if isinstance(article, dict):
        return article
    return {
        "title": getattr(article, "title", "") or "",
        "url": getattr(article, "url", "") or "",
        "summary": getattr(article, "summary", "") or "",
        "published_at": getattr(article, "published_at", None),
        "category": getattr(article, "category", "") or "",
    }


def _format_published_at(value: Any) -> str:
    """Render a publication timestamp as YYYY-MM-DD, tolerating junk."""
    if not value:
        return ""
    text = str(value)
    # Keep it dependency-free: parse the leading ISO date portion.
    match = re.match(r"(\d{4}-\d{2}-\d{2})", text)
    return match.group(1) if match else ""


def build_grounded_prompt(query: str, articles: List[Any]) -> Optional[Tuple[str, str]]:
    """Build (user_prompt) content blocks with [n]-numbered articles.

    Returns None when no article carries usable title or summary text —
    synthesizing over an empty context would push the model toward invention.
    """
    blocks: List[str] = []
    used_any = False
    for idx, article in enumerate(articles[:MAX_ARTICLES_IN_PROMPT], start=1):
        data = _as_mapping(article)
        summary = (data.get("summary") or "").strip()[:SUMMARY_CHARS_PER_ARTICLE]
        title = (data.get("title") or "").strip()
        if not title and not summary:
            continue
        used_any = True
        lines = [f"[{idx}] {title}"]
        url = (data.get("url") or "").strip()
        published = _format_published_at(data.get("published_at"))
        meta = []
        if published:
            meta.append(f"發布日期：{published}")
        if data.get("category"):
            meta.append(f"分類：{data['category']}")
        if meta:
            lines.append("｜".join(meta))
        if url:
            lines.append(f"網址：{url}")
        if summary:
            lines.append(f"摘要：{summary}")
        blocks.append("\n".join(lines))

    if not used_any:
        return None

    # Rule 4 of the system prompt ("answer in the query's language") proved
    # unreliable with qwen on English queries (benchmark G2: 3/3 rounds
    # answered zh). Detect the language here and state it explicitly —
    # concrete instructions beat self-discipline for language adherence.
    has_cjk = any("\u3400" <= ch <= "\u9fff" for ch in query)
    lang_hint = "本題請使用繁體中文（台灣用語）回答。" if has_cjk else "Answer this question in English."
    user_prompt = f"使用者問題：{query}\n\n【參考文章】\n" + "\n\n".join(blocks) + f"\n\n{lang_hint}其餘規則照系統說明。"
    return user_prompt


def _clean_answer(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    cleaned = text.strip()
    # Strip markdown fences the model may add despite instructions.
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z]*\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    if not cleaned:
        return None
    if not _CITATION_RE.search(cleaned):
        # No citation usually means the model ignored grounding rules; treat
        # as unusable rather than shipping an unattributed answer. Exception:
        # an explicit "articles don't cover this" refusal is a *correct*
        # grounded outcome — passing it through lets the chat show the
        # honest "insufficient material" reply instead of dropping to a
        # generic template (benchmark G4: model refused without citing).
        lowered = cleaned[:80].lower()
        if any(
            key in cleaned[:120]
            for key in ("不足以回答", "無法回答", "insufficient", "not enough", "do not contain")
        ):
            logger.info("Synthesis returned an explicit insufficiency refusal; keeping it.")
            return cleaned
        logger.warning("Synthesized answer lacks [n] citations; discarding (head=%r)", lowered)
        return None
    return cleaned


async def synthesize_grounded_answer(
    query: str,
    articles: List[Any],
    llm_service: Optional[Any] = None,
) -> Optional[str]:
    """Ask the LLM to answer `query` using only the provided article summaries.

    Follows the project's centralized model selection (smart tier from
    app/core/model_config.py — this is long-form generation). Returns None on
    any failure so callers can fall back to their existing template reply.
    """
    try:
        from app.services.llm_service import LLMService

        service = llm_service or LLMService()
        built = build_grounded_prompt(query, articles)
        if built is None:
            return None
        user_prompt = built
        background_pacer.note_interactive()

        async def make_api_call():
            return await service.client.chat.completions.create(
                model=service.summarize_model or smart_model(),
                messages=[
                    {"role": "system", "content": _SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.3,
                max_tokens=600,
            )

        response = await service._call_groq(
            make_api_call, context=f"qa_grounding(query='{(query or '')[:50]}')"
        )
        raw_content = response.choices[0].message.content
        answer = _clean_answer(raw_content)
        if answer is None:
            logger.info(
                "Grounded synthesis produced no usable answer for query=%r",
                (query or "")[:80],
            )
        return answer
    except Exception as exc:  # noqa: BLE001 - synthesis must never break search
        logger.warning("Grounded synthesis failed; falling back to template: %s", exc)
        return None
