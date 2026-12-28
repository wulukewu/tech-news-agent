"""Problems found when people tried the chat: wrong follow-ups, feeds they never
subscribed to, refused definitions, and answers cut in half."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from openai import APIConnectionError

from app.api import _qa_helpers as helpers
from app.core.ai_busy import AIBusyError, busy_message
from app.qa_agent import grounded_synthesis as synthesis
from app.qa_agent.action_registry import ActionContext, PreviousAnswer, run_search
from app.qa_agent.query_routing import (
    about_own_stack,
    is_overview,
    named_article,
    names_something_else,
    needs_dispatcher,
    referred_index,
    refers_back,
)


def article(number):
    return helpers._to_article({"id": f"a{number}", "title": f"T{number}", "ai_summary": "S"})


def context(query, previous=None):
    return ActionContext(
        supabase=MagicMock(),
        user_id="u1",
        discord_id="d1",
        query=query,
        conversation_id="c1",
        decision=SimpleNamespace(search_query=None),
        previous=previous,
    )


@pytest.mark.parametrize(
    ("query", "dispatcher", "overview", "back"),
    [
        ("Kubernetes 1.36 改了什麼？", False, False, False),
        ("我訂閱的來源最近有什麼值得注意的？幫我整理重點", False, True, False),
        ("What's new in my feeds this week?", False, True, False),
        ("最近 Rust 有什麼新文章", False, False, False),
        ("第二篇講詳細一點", False, False, True),
        ("這篇裡面的 Pod 是什麼意思", False, False, True),
        ("Tell me more about the second one", False, False, True),
        ("為什麼？", False, False, True),
        ("幫我深入分析這篇文章：Velero 進入 CNCF 的這篇", False, False, False),
        ("改成每週通知我", True, False, False),
        ("我不想看 Web3 的文章", True, False, False),
        ("你能做什麼？", True, False, False),
    ],
)
def test_routing(query, dispatcher, overview, back):
    assert needs_dispatcher(query) is dispatcher
    assert is_overview(query) is overview
    assert refers_back(query) is back


def test_named_article():
    assert named_article("幫我深入分析這篇文章：A: B 篇") == "A: B 篇"
    assert named_article("請分析《Go 1.27》這篇文章，整理出結論") == "Go 1.27"
    assert named_article("Go 1.27 有什麼") is None


@pytest.mark.asyncio
async def test_follow_up_uses_the_articles_of_the_last_answer():
    previous = PreviousAnswer("有什麼新聞", "一 [1]\n二 [2]", [article(1), article(2)])
    answer = AsyncMock(return_value="它在講 S [1]")
    with (
        patch.object(synthesis, "synthesize_grounded_answer", answer),
        patch.object(helpers, "_search_articles_by_query", AsyncMock()) as search,
    ):
        result = await run_search(context("第二篇講詳細一點", previous))

    search.assert_not_awaited()
    assert answer.await_args.kwargs["previous"] == ("有什麼新聞", "一 [1]\n二 [2]")
    # It is clear which one is meant, so only that one is read, and the model is told.
    assert [a.title for a in answer.await_args.args[1]] == ["T2"]
    assert "《T2》" in answer.await_args.args[0]
    assert [a.title for a in result.articles] == ["T2"]


def test_previous_answer_is_the_latest_one_with_articles():
    stored = article(1).model_dump(mode="json")
    newest_first = [
        {"role": "assistant", "metadata": {"articles": []}},
        {"role": "user", "content": "謝謝"},
        {"role": "assistant", "metadata": {"articles": [stored], "answer": "答 [1]"}},
        {"role": "user", "content": "問題"},
    ]
    found = helpers._previous_answer(newest_first)
    assert (found.question, found.answer, found.articles[0].title) == ("問題", "答 [1]", "T1")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("feeds", "expected", "outside"), [(["f2"], ["b"], False), (["f9"], ["a", "b"], True)]
)
async def test_search_prefers_subscribed_feeds(feeds, expected, outside):
    rows = [
        {"id": "a", "title": "a", "similarity": 0.9},
        {"id": "b", "title": "b", "similarity": 0.8},
    ]
    client = MagicMock()
    client.rpc.return_value.execute.return_value.data = rows
    client.table.return_value.select.return_value.in_.return_value.execute.return_value.data = [
        {"id": "a", "feed_id": "f1"},
        {"id": "b", "feed_id": "f2"},
    ]
    with (
        patch(
            "app.services.supabase_service.SupabaseService", return_value=MagicMock(client=client)
        ),
        patch("app.services.voyage_embedding.embed_text", AsyncMock(return_value=[0.1])),
        patch.object(helpers, "_subscribed_feed_ids", return_value=feeds),
    ):
        outcome = await helpers._search_articles_by_query("q", user_id="u1")

    assert [a.title for a in outcome.articles] == expected
    assert outcome.outside_subscriptions is outside


@pytest.mark.asyncio
async def test_busy_ai_still_shows_what_the_search_found():
    outcome = helpers.ArticleSearchOutcome([article(1)], mode="vector")
    with (
        patch.object(helpers, "_search_articles_by_query", AsyncMock(return_value=outcome)),
        patch.object(synthesis, "synthesize_grounded_answer", AsyncMock(side_effect=AIBusyError())),
    ):
        result = await run_search(context("Rust 的所有權"))
    assert "相關文章" in result.insights[0]
    assert [a.title for a in result.articles] == ["T1"]


@pytest.mark.asyncio
async def test_no_model_available_is_reported_as_busy():
    error = APIConnectionError(message="429", request=httpx.Request("POST", "https://x"))
    service = MagicMock(_call_groq=AsyncMock(side_effect=error))
    with pytest.raises(AIBusyError):
        await synthesis.synthesize_grounded_answer("q", [article(1)], llm_service=service)


def test_busy_message_gives_the_waiting_time():
    assert "14 分鐘" in busy_message(860)
    assert "一分鐘" in busy_message(12)


@pytest.mark.parametrize(
    ("raw", "cleaned"),
    [
        ("重點【1】與【2†來源】", "重點[1]與[2]"),
        ("兩篇都提到 [1, 2]", "兩篇都提到 [1][2]"),
        ("【一般知識】Pod 是最小的部署單位。", "【一般知識】Pod 是最小的部署單位。"),
        ("摘要沒有提到人數。", "摘要沒有提到人數。"),
        ("沒有出處的說法", synthesis.NOT_FOUND),
    ],
)
def test_clean_answer(raw, cleaned):
    assert synthesis._clean_answer(raw) == cleaned


def test_a_cut_off_answer_ends_at_a_full_sentence():
    assert synthesis._clean_answer("第一點 [1]。第二點講到一", cut_off=True) == "第一點 [1]。"


@pytest.mark.parametrize(
    ("query", "count", "index"),
    [("第二篇講詳細一點", 3, 1), ("the third one", 3, 2), ("第五篇", 3, None), ("這篇", 1, 0), ("這篇", 3, None)],
)
def test_referred_index(query, count, index):
    assert referred_index(query, count) == index


def test_only_real_quotes_are_kept():
    answer = "一 [1]\n> Set hostUsers to false. [1]\n二\n> Made up sentence here [1]\n三"
    text = "To enable it, set `hostUsers` to false."
    assert synthesis.keep_real_quotes(answer, text) == "一 [1]\n> Set hostUsers to false.\n二 [1]\n三"


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        # The claim has its own source, so the dropped quotes' numbers go with them.
        ("重點 [3]。\n\n> Made up sentence [4]\n> Another invented one [5]", "重點 [3]。"),
        # The claim has none, so it takes them, even across a blank line.
        ("重點\n\n> Made up sentence [4]\n> Another invented one [5]", "重點 [4] [5]"),
        # A real quote in between is left as it is.
        (
            "重點 [1]\n> Set hostUsers to false. [1]\n> Made up sentence [2]",
            "重點 [1]\n> Set hostUsers to false.",
        ),
    ],
)
def test_dropped_quotes_leave_no_stray_citations(answer, expected):
    assert synthesis.keep_real_quotes(answer, "Set hostUsers to false.") == expected


def test_the_only_article_stays_even_without_a_citation():
    assert synthesis.keep_cited("【一般知識】說明", [article(1)])[1] == [article(1)]
    assert synthesis.keep_cited("說明", [article(1), article(2)])[1] == []


def test_full_text_replaces_the_summary_in_the_prompt():
    prompt = synthesis.build_grounded_prompt("q", [article(1)], full_text="The whole text")
    assert "全文：\nThe whole text" in prompt
    assert "摘要：S" not in prompt


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("最近有什麼跟我用的東西有關", True),
        ("最近有什麼會影響我的環境？", True),
        ("我在用的技術有什麼更新", True),
        ("有什麼新聞跟我有關？", True),
        ("what's new in my stack", True),
        ("這篇跟我有什麼關係？", False),
        ("跟我說明什麼是 Pod", False),
        ("我的專案該用 React 還是 Vue？", False),
    ],
)
def test_about_own_stack(query, expected):
    assert about_own_stack(query) is expected


def test_commands_that_no_source_contains_are_flagged():
    source = "Edit config.yaml and run `kubelet --pod-max-pids 100`"
    assert "官方文件" not in synthesis.flag_unchecked_commands(
        "執行 `kubelet --pod-max-pids 100`，看 `kubelet` [1]", source
    )
    assert "官方文件" in synthesis.flag_unchecked_commands("編輯 `/etc/rancher/k3s.yaml` [1]", source)
    assert "官方文件" in synthesis.flag_unchecked_commands("這樣做 [1]\n```sh\nrm x\n```", source)


def test_a_list_of_numbers_in_the_only_article_is_not_a_citation():
    text = "把 [1, 2, 3] 畫成圖 [1]"
    assert synthesis._clean_answer(text, one_article=True) == text
    assert synthesis._clean_answer("見 [1, 2]") == "見 [1][2]"


# A conversation about one article. The questions are those of the first real user
# (2026-12-28), whose fourth answer came from a different article.


def test_the_article_being_discussed_is_known_from_the_last_answer():
    one, two = article(1), article(2)
    assert PreviousAnswer("q", "a", [one], "title").subject is one
    assert PreviousAnswer("q", "a", [one, two], "subject").subject is one
    assert PreviousAnswer("q", "a", [one], "previous").subject is one
    assert PreviousAnswer("q", "a", [one, two], "previous").subject is None
    assert PreviousAnswer("q", "a", [one], "vector").subject is None


async def ask(query, previous, found, reply):
    outcome = helpers.ArticleSearchOutcome(found, mode="vector")
    answer = AsyncMock(return_value=reply)
    with (
        patch.object(synthesis, "synthesize_grounded_answer", answer),
        patch.object(
            helpers, "_search_articles_by_query", AsyncMock(return_value=outcome)
        ) as search,
        patch("app.services.article_reader.get_content", AsyncMock(return_value="TEXT")) as text,
    ):
        result = await run_search(context(query, previous))
    return result, answer, search, text


@pytest.mark.asyncio
@pytest.mark.parametrize("query", ["這會對我們有什麼影響嗎", "我們應該做什麼去應對呢", "這會影響我嗎", "What should we do?"])
async def test_follow_up_stays_with_the_article_being_discussed(query):
    subject = article(1)
    previous = PreviousAnswer("整理重點", "重點 [1]", [subject], "title")
    result, answer, _, text = await ask(
        query, previous, [article(2), subject, article(3)], "補充 [2]。這篇沒有提到 [1]"
    )
    assert [a.title for a in answer.await_args.args[1]] == ["T1", "T2", "T3"]
    assert answer.await_args.kwargs["full_text"] == "TEXT"
    assert text.await_args.args[1] == subject.article_id
    # Still first, so the next question is about it too.
    assert [a.title for a in result.articles] == ["T1", "T2"]
    assert result.answer == "補充 [2]。這篇沒有提到 [1]"
    assert result.search_mode == "subject"


@pytest.mark.asyncio
async def test_naming_something_else_searches_for_that():
    previous = PreviousAnswer("整理重點", "重點 [1]", [article(1)], "title")
    _, answer, search, _ = await ask("Kubernetes 最近有什麼更新？", previous, [article(2)], "有 [1]")
    assert search.await_args.args[0] == "Kubernetes 最近有什麼更新？"
    assert [a.title for a in answer.await_args.args[1]] == ["T2"]


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("Kubernetes 最近有什麼更新？", True),
        ("Kubernetes 1.36 改了什麼？", True),
        ("Claude 在裡面做了什麼", False),
        ("Claude 最近有什麼更新", False),
        ("我的 CSV 也能這樣做嗎？", False),
        ("我們該怎麼應對", False),
        ("What about Kubernetes?", True),
        ("What did Claude do?", False),
        ("What should we do?", False),
    ],
)
def test_names_something_else(query, expected):
    assert names_something_else(query, "Hyman used claude to plan it") is expected


@pytest.mark.asyncio
async def test_an_answer_from_other_articles_ends_the_discussion():
    previous = PreviousAnswer("整理重點", "重點 [1]", [article(1)], "title")
    result, *_ = await ask("容器調度改了什麼？", previous, [article(2)], "改了 [2]")
    assert [a.title for a in result.articles] == ["T2"]
    assert result.search_mode == "vector"


@pytest.mark.asyncio
@pytest.mark.parametrize("query", ["還有其他文章嗎", "這方面最近有什麼新聞", "any similar articles?"])
async def test_asking_for_other_articles_searches_again(query):
    previous = PreviousAnswer("整理重點", "重點 [1]", [article(1)], "title")
    _, answer, search, _ = await ask(query, previous, [article(2), article(3)], "有 [1]")
    assert search.await_args.args[0] == query
    assert [a.title for a in answer.await_args.args[1]] == ["T2", "T3"]


def test_only_the_article_being_discussed_gets_its_full_text():
    prompt = synthesis.build_grounded_prompt("q", [article(1), article(2)], full_text="Whole text")
    assert prompt.count("Whole text") == 1
    assert prompt.count("摘要：") == 1
