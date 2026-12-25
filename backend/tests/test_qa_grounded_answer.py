"""Tests for the grounded-answer feature (feat: citation answer).

Covers:
1. The synthesized answer flows back through the query endpoint intact
   (`answer` field + insight text, mocked LLM — no real API calls).
2. Empty search results surface index coverage (total count + date range).
3. `search_mode` metadata is honest: 'vector' vs 'keyword' fallback, and the
   keyword path no longer fabricates relevance scores.
4. Citation numbering in the synthesis prompt matches article order [1..n].
"""

import asyncio
from datetime import datetime
from typing import Any, Dict, Optional
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api._qa_helpers import (
    ArticleSearchOutcome,
    ArticleSummaryResponse,
    QAQueryResponse,
    _get_article_index_stats,
    _process_query_with_intent,
    _search_articles_by_query,
)
from app.qa_agent.grounded_synthesis import build_grounded_prompt

# --------------------------------------------------------------------------- #
# Fixtures / helpers


def make_article(idx: int) -> ArticleSummaryResponse:
    return ArticleSummaryResponse(
        article_id=f"art-{idx}",
        title=f"Article {idx} title",
        summary=f"Summary of article {idx}.",
        url=f"https://example.com/{idx}",
        relevance_score=0.8,
        reading_time=3,
        key_insights=[],
        published_at=datetime(2026, 1, idx),
        category="Technology",
    )


class FakeSupabase:
    """Minimal SupabaseService stand-in exposing .client.table chains."""

    def __init__(self):
        self.client = MagicMock()
        self.client.table.return_value = MagicMock()

    async def get_user_by_id(self, user_id):  # pragma: no cover - simple stub
        return {"id": user_id, "discord_id": ""}


class FakeDispatcher:
    """Returns a canned dispatch decision (search by default)."""

    def __init__(self, decision: Optional[Dict[str, Any]] = None, **_kwargs):
        self._decision = decision or {
            "thought": "",
            "action": "search",
            "search_query": "k8s",
            "memory_to_record": None,
            "action_args": {},
            "reply_content": None,
        }

    async def dispatch(self, **kwargs):  # noqa: ANN003
        return dict(self._decision)


def make_llm_stub(answer_text: str) -> Any:
    """LLMService stand-in that records prompts and returns a fixed answer."""

    class _Stub:
        summarize_model = "stub-smart-model"

        def __init__(self):
            self.client = MagicMock()
            self.captured_messages = []

        async def _call_groq(self, api_call_func, context: str = ""):
            return await api_call_func()

    stub = _Stub()
    completion = MagicMock()
    completion.choices = [MagicMock(message=MagicMock(content=answer_text))]
    create = AsyncMock(return_value=completion)

    async def capturing_create(**kwargs):  # noqa: ANN003
        stub.captured_messages = kwargs["messages"]
        return await create(**kwargs)

    stub.client.chat.completions.create = capturing_create
    return stub


# --------------------------------------------------------------------------- #
# 1. Synthesized answer flows through the endpoint


@pytest.mark.asyncio
async def test_search_synthesis_flows_through_endpoint():
    """action=search → synthesis answer lands in resp.answer and insights[0]."""
    outcome = ArticleSearchOutcome([make_article(1), make_article(2)], mode="vector")
    synthesized = "pgvector 是 Postgres 的向量套件 [1][2]。"

    with (
        patch(
            "app.api._qa_helpers._search_articles_by_query",
            new=AsyncMock(return_value=outcome),
        ),
        patch(
            "app.qa_agent.grounded_synthesis.synthesize_grounded_answer",
            new=AsyncMock(return_value=synthesized),
        ),
        patch(
            "app.qa_agent.agent_dispatcher.QAAgentDispatcher",
            FakeDispatcher,
        ),
    ):
        resp = await _process_query_with_intent("user-1", "什麼是 pgvector？", "conv-1")

    assert isinstance(resp, QAQueryResponse)
    assert resp.answer == synthesized
    assert resp.insights == [synthesized]
    assert resp.search_mode == "vector"
    assert len(resp.articles) == 2
    assert resp.intent == "question"


@pytest.mark.asyncio
async def test_search_synthesis_failure_keeps_template_fallback():
    """Synthesis unavailable → previous template insight remains, answer=None."""
    outcome = ArticleSearchOutcome([make_article(1)], mode="keyword")

    with (
        patch(
            "app.api._qa_helpers._search_articles_by_query",
            new=AsyncMock(return_value=outcome),
        ),
        patch(
            "app.qa_agent.grounded_synthesis.synthesize_grounded_answer",
            new=AsyncMock(return_value=None),
        ),
        patch(
            "app.qa_agent.agent_dispatcher.QAAgentDispatcher",
            FakeDispatcher,
        ),
    ):
        resp = await _process_query_with_intent("user-1", "rust 好學嗎", "conv-1")

    assert resp.answer is None
    assert any("已為您搜尋" in line for line in resp.insights)


# --------------------------------------------------------------------------- #
# 2. Empty results surface index coverage


@pytest.mark.asyncio
async def test_empty_result_includes_count_and_date_range():
    """Empty hits → copy states total articles + earliest/latest dates."""
    from app.qa_agent.action_registry import ActionContext, execute_action
    from app.qa_agent.agent_dispatcher import DispatcherDecision

    decision = DispatcherDecision.model_validate({"action": "search", "search_query": "量子運算"})
    ctx = ActionContext(
        supabase=FakeSupabase(),
        user_id="user-1",
        discord_id="dc-1",
        query="幫我找量子運算文章",
        conversation_id="conv-1",
        decision=decision,
    )

    stats = {"total": 42, "earliest": "2025-01-03", "latest": "2026-12-08"}
    with (
        patch(
            "app.api._qa_helpers._search_articles_by_query",
            new=AsyncMock(return_value=ArticleSearchOutcome([], mode="keyword")),
        ),
        patch(
            "app.api._qa_helpers._get_article_index_stats",
            new=AsyncMock(return_value=stats),
        ),
    ):
        result = await execute_action(ctx)

    message = result.insights[0]
    assert "42 篇文章" in message
    assert "2025-01-03" in message
    assert "2026-12-08" in message


@pytest.mark.asyncio
async def test_empty_result_without_stats_keeps_original_copy():
    from app.qa_agent.action_registry import ActionContext, execute_action
    from app.qa_agent.agent_dispatcher import DispatcherDecision

    decision = DispatcherDecision.model_validate({"action": "search", "search_query": "冷門主題"})
    ctx = ActionContext(
        supabase=FakeSupabase(),
        user_id="user-1",
        discord_id="dc-1",
        query="冷門主題",
        conversation_id="conv-1",
        decision=decision,
    )

    with (
        patch(
            "app.api._qa_helpers._search_articles_by_query",
            new=AsyncMock(return_value=ArticleSearchOutcome([], mode="keyword")),
        ),
        patch(
            "app.api._qa_helpers._get_article_index_stats",
            new=AsyncMock(return_value=None),
        ),
    ):
        result = await execute_action(ctx)

    assert "找不到相關文章" in result.insights[0]


# --------------------------------------------------------------------------- #
# 3. Honest search_mode metadata


@pytest.mark.asyncio
async def test_keyword_fallback_mode_and_zero_relevance():
    """No embedding available → keyword fallback, mode='keyword', score 0."""
    fake_sb = MagicMock()
    fake_sb.client.table.return_value.select.return_value.or_.return_value.order.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[
            {
                "id": "abc",
                "title": "Keyword hit",
                "url": "https://example.com/k",
                "ai_summary": "sum",
                "published_at": datetime(2026, 2, 1).isoformat(),
                "category": "Tech",
                "feeds": None,
            }
        ],
        count=None,
    )

    with (
        patch(
            "app.services.voyage_embedding.embed_text",
            new=AsyncMock(return_value=None),
        ),
        patch(
            "app.services.supabase_service.SupabaseService",
            return_value=fake_sb,
        ),
    ):
        outcome = await _search_articles_by_query("What is k8s?")

    assert outcome.mode == "keyword"
    assert len(outcome.articles) == 1
    assert outcome.articles[0].relevance_score == 0.0


@pytest.mark.asyncio
async def test_vector_path_reports_vector_mode():
    fake_sb = MagicMock()
    fake_sb.client.rpc.return_value.execute.return_value = MagicMock(
        data=[
            {
                "id": "vec-1",
                "title": "Vector hit",
                "url": "https://example.com/v",
                "ai_summary": "sum",
                "similarity": 0.77,
                "published_at": datetime(2026, 3, 1).isoformat(),
                "category": "Tech",
            }
        ]
    )

    with (
        patch(
            "app.services.voyage_embedding.embed_text",
            new=AsyncMock(return_value=[[0.1] * 4]),
        ),
        patch(
            "app.services.supabase_service.SupabaseService",
            return_value=fake_sb,
        ),
    ):
        outcome = await _search_articles_by_query("向量搜尋")

    assert outcome.mode == "vector"
    assert outcome.articles[0].relevance_score == 0.77


@pytest.mark.asyncio
async def test_search_mode_reaches_endpoint_response():
    outcome = ArticleSearchOutcome([make_article(1)], mode="keyword")
    with (
        patch(
            "app.api._qa_helpers._search_articles_by_query",
            new=AsyncMock(return_value=outcome),
        ),
        patch(
            "app.qa_agent.grounded_synthesis.synthesize_grounded_answer",
            new=AsyncMock(return_value=None),
        ),
        patch(
            "app.qa_agent.agent_dispatcher.QAAgentDispatcher",
            FakeDispatcher,
        ),
    ):
        resp = await _process_query_with_intent("user-1", "k8s 文章", "conv-1")

    assert resp.search_mode == "keyword"


# --------------------------------------------------------------------------- #
# 4. Citation numbering matches article order


def test_prompt_numbers_articles_in_order():
    articles = [make_article(i) for i in range(1, 4)]
    built = build_grounded_prompt("三篇怎麼引用？", articles)
    assert built is not None
    user_prompt = built

    first_pos = user_prompt.index("[1] Article 1 title")
    second_pos = user_prompt.index("[2] Article 2 title")
    third_pos = user_prompt.index("[3] Article 3 title")
    assert first_pos < second_pos < third_pos


def test_prompt_is_none_for_contentless_articles():
    blank = ArticleSummaryResponse(
        article_id="x",
        title=" ",
        summary="",
        url="https://example.com",
        relevance_score=0,
        reading_time=1,
        key_insights=[],
        published_at=None,
        category="",
    )
    assert build_grounded_prompt("q", [blank]) is None


@pytest.mark.asyncio
async def test_synthesis_sends_numbered_context_to_llm():
    """The LLM receives [n]-numbered blocks matching the returned order."""
    stub = make_llm_stub("答案 [1][2]")
    articles = [make_article(1), make_article(2)]

    from app.qa_agent.grounded_synthesis import synthesize_grounded_answer

    answer = await synthesize_grounded_answer("測試問題", articles, llm_service=stub)

    assert answer == "答案 [1][2]"
    system_msgs = [m for m in stub.captured_messages if m["role"] == "system"]
    user_msgs = [m for m in stub.captured_messages if m["role"] == "user"]
    assert len(system_msgs) == 1 and len(user_msgs) == 1
    assert "[1] Article 1 title" in user_msgs[0]["content"]
    assert "[2] Article 2 title" in user_msgs[0]["content"]


@pytest.mark.asyncio
async def test_citationless_answers_are_not_shown():
    """Text that names no source is replaced by an honest refusal."""
    stub = make_llm_stub("一段完全沒有引用標記的回答")
    from app.qa_agent.grounded_synthesis import NOT_FOUND, synthesize_grounded_answer

    answer = await synthesize_grounded_answer("q", [make_article(1)], llm_service=stub)
    assert answer == NOT_FOUND


@pytest.mark.asyncio
async def test_index_stats_helper_reads_supabase():
    fake_sb = MagicMock()
    exec_resp = MagicMock(data=[{"published_at": "2025-06-15T00:00:00+00:00"}], count=87)
    fake_sb.client.table.return_value.select.return_value.order.return_value.limit.return_value.execute.side_effect = [
        exec_resp,
        exec_resp,
    ]

    with patch("app.api._qa_helpers._get_supabase", return_value=fake_sb):
        stats = await _get_article_index_stats()

    assert stats == {"total": 87, "earliest": "2025-06-15", "latest": "2025-06-15"}


class TestLanguageHintInPrompt:
    def test_cjk_query_gets_zh_hint(self):
        from app.qa_agent.grounded_synthesis import build_grounded_prompt

        built = build_grounded_prompt("在 Kubernetes 上跑 agent 安全嗎？", [make_article(1)])
        assert built is not None
        assert "繁體中文" in built

    def test_ascii_query_gets_en_hint(self):
        from app.qa_agent.grounded_synthesis import build_grounded_prompt

        built = build_grounded_prompt(
            "What did the GPT-5.5 evaluation conclude?", [make_article(1)]
        )
        assert built is not None
        assert "Answer this question in English" in built


class TestInsufficiencyRefusalPassthrough:
    async def test_explicit_refusal_without_citations_is_kept(self):
        """G4 finding: qwen answers '索引中的文章不足以回答...' with no [n] tags.
        That IS a correct grounded outcome; discarding it degraded to the
        generic template and lost the honest reply."""
        from types import SimpleNamespace

        from app.qa_agent.grounded_synthesis import synthesize_grounded_answer

        resp = SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content="索引中的文章不足以回答此問題。"), finish_reason="stop"
                )
            ]
        )

        class _Svc:
            summarize_model = "test-model"

            class client:  # noqa: N801
                class chat:  # noqa: N801
                    class completions:  # noqa: N801
                        @staticmethod
                        async def create(**kw):
                            return resp

            async def _call_groq(self, fn, context=""):
                return await fn()

        answer = await synthesize_grounded_answer("Q?", [make_article(1)], llm_service=_Svc())
        assert answer is not None
        assert "不足以回答" in answer

    async def test_citationless_blather_is_not_shown(self):
        from types import SimpleNamespace

        from app.qa_agent.grounded_synthesis import NOT_FOUND, synthesize_grounded_answer

        resp = SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content="這是一段沒有引用也沒有拒答意圖的自由發揮。"), finish_reason="stop"
                )
            ]
        )

        class _Svc:
            summarize_model = "test-model"

            class client:  # noqa: N801
                class chat:  # noqa: N801
                    class completions:  # noqa: N801
                        @staticmethod
                        async def create(**kw):
                            return resp

            async def _call_groq(self, fn, context=""):
                return await fn()

        answer = await synthesize_grounded_answer("Q?", [make_article(1)], llm_service=_Svc())
        assert answer == NOT_FOUND


class TestKeywordSubstringRanking:
    def test_rust_exact_match_beats_trust_substring_hits(self):
        """Benchmark G4 root cause: '%rust%' ilike matches every 'tRUSt'
        article; recency ordering buried the only real Rust article. The
        local re-ranker must promote word-boundary matches."""
        from unittest.mock import AsyncMock, MagicMock, patch

        rows = [
            {
                "id": f"t{i}",
                "title": "Trustworthy AI thing",
                "ai_summary": "A trusted framework for trust and tRUSt analysis",
                "url": f"https://e.io/t{i}",
                "published_at": f"2026-05-0{i}T00:00:00+00:00",
                "category": "AI & Machine Learning",
                "actionable_takeaway": None,
                "tinkering_index": 3,
                "feeds": {"category": None},
            }
            for i in range(1, 7)
        ]
        rows.append(
            {
                "id": "rust1",
                "title": "Making Rust Workers reliable: panic recovery",
                "ai_summary": "Rust workers in WASM recover from panic/abort.",
                "url": "https://e.io/rust",
                "published_at": "2026-04-22T00:00:00+00:00",
                "category": "Systems",
                "actionable_takeaway": None,
                "tinkering_index": 4,
                "feeds": {"category": None},
            }
        )

        mock_resp = MagicMock()
        mock_resp.data = rows
        with patch("app.services.supabase_service.SupabaseService") as MockSS:
            svc = MockSS.return_value
            (
                svc.client.table.return_value.select.return_value.or_.return_value.order.return_value.limit.return_value.execute
            ).return_value = mock_resp

            with patch(
                "app.services.voyage_embedding.embed_text", new=AsyncMock(return_value=None)
            ):
                outcome = asyncio.run(
                    _search_articles_by_query("Rust Workers 在 WASM 環境的 panic 復原？")
                )

        assert outcome.mode == "keyword"
        top_ids = [a.article_id for a in outcome.articles[:2]]
        assert "rust1" in top_ids, f"rust article must rank first-ish; got {top_ids}"


async def test_plain_words_are_asked_for_and_the_only_article_is_the_source():
    from unittest.mock import AsyncMock, MagicMock

    from app.qa_agent.grounded_synthesis import synthesize_grounded_answer

    choice = MagicMock(finish_reason="stop")
    choice.message.content = "這像是一台自動包裝機。"
    call = AsyncMock(return_value=MagicMock(choices=[choice]))
    service = MagicMock()

    async def run(fn, context=""):
        return await fn()

    service._call_groq = run
    service.client.chat.completions.create = call
    answer = await synthesize_grounded_answer(
        "用白話講這篇的重點", [make_article(1)], llm_service=service, full_text="Some text."
    )
    assert answer == "這像是一台自動包裝機。 [1]"
    assert "不懂這個領域的人" in call.await_args.kwargs["messages"][-1]["content"]
