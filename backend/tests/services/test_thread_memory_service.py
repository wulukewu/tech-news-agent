"""Regression tests: history compression must never cost the user their answer."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.thread_memory_service import ThreadMemoryService, is_greeting


@pytest.fixture
def service():
    svc = ThreadMemoryService(supabase_service=MagicMock(), llm_service=MagicMock())
    svc.llm_service.generate_thread_answer = AsyncMock(return_value="the answer")
    svc.get_or_create_thread_conversation = AsyncMock(return_value=SimpleNamespace(id="conv-1"))
    svc.save_user_message = AsyncMock()
    svc.save_assistant_message = AsyncMock()
    svc.build_prompt_payload = AsyncMock(
        return_value={"summary": "", "rag_context": "", "recent_messages": []}
    )
    svc.should_compress = AsyncMock(return_value=True)
    svc.compress_history = AsyncMock()
    return svc


async def _ask(svc):
    outcome = SimpleNamespace(articles=[], mode="keyword")
    with patch("app.api._qa_helpers._search_articles_by_query", AsyncMock(return_value=outcome)):
        return await svc.process_thread_query(
            user_id="user-1", thread_id="thread-1", query="Rust news", title="t"
        )


async def _drain():
    for _ in range(5):
        await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_answer_returned_and_compression_runs_when_history_is_long(service):
    result = await _ask(service)
    await _drain()

    assert result["answer"] == "the answer"
    service.compress_history.assert_awaited_once_with("conv-1", "thread-1")


@pytest.mark.asyncio
async def test_answer_returned_when_compression_check_fails(service):
    service.should_compress.side_effect = RuntimeError("db down")

    assert (await _ask(service))["answer"] == "the answer"


@pytest.mark.asyncio
async def test_answer_returned_when_background_compression_fails(service):
    service.compress_history.side_effect = RuntimeError("llm down")

    result = await _ask(service)
    await _drain()

    assert result["answer"] == "the answer"
    service.compress_history.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("text", ["hi", "Hello!", "你好～"])
async def test_greeting_skips_search_and_llm(service, text):
    with patch("app.api._qa_helpers._search_articles_by_query", AsyncMock()) as search:
        result = await service.process_thread_query(
            user_id="user-1", thread_id="thread-1", query=text, title="t"
        )

    assert result["articles"] == []
    search.assert_not_awaited()
    service.llm_service.generate_thread_answer.assert_not_awaited()
    service.save_assistant_message.assert_awaited_once()


@pytest.mark.parametrize("text", ["hi, what's new in Rust?", "AI", "Go"])
def test_real_questions_are_not_greetings(text):
    assert not is_greeting(text)


@pytest.mark.asyncio
async def test_old_citation_markers_are_removed_from_history(service):
    service._message_repo.get_messages_by_thread = AsyncMock(
        return_value=[
            SimpleNamespace(role="assistant", content="Patched [2]."),
            SimpleNamespace(role="user", content="what is [2]?"),
        ]
    )

    assert await service.get_recent_messages("thread-1") == [
        {"role": "user", "content": "what is [2]?"},
        {"role": "assistant", "content": "Patched."},
    ]
