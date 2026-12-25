"""Reading articles for the user: page text, the guide, and what gets stored."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from openai import APIConnectionError

from app.core.ai_busy import AIBusyError
from app.schemas.article import ArticleSchema
from app.services import article_content, article_reader
from app.services.article_depth import depth_index

BODY = "Rust 1.99 makes builds 12.5% faster. " * 40
PAGE = f"""<html><body><nav>Menu</nav><div class="has-sidebar"><article class="newsletter-post">
<h1>Rust 1.99</h1><p>{BODY}</p><h2>How to upgrade</h2><ul><li>Run <b>rustup</b></li></ul>
<pre>rustup update\n  stable</pre><div class="related-posts"><p>Other post</p></div></article></div></body></html>"""

REPLY = {
    "verdict": "Rust 1.99 編譯更快，值得關注",
    "points": ["1. 編譯快 12.5%", "記憶體少 99.9%", "用 rustup 升級"],
    "prerequisites": [{"term": "rustup", "meaning": "安裝工具"}] * 5,
    "audience": "Rust 開發者",
    "section": "how to upgrade",
    "section_reason": "有步驟",
    "content_type": "guide",
    "practical_complexity": 3,
    "theoretical_depth": "2",
    "actionability": 9,
}


def test_extract_text_keeps_the_article_and_its_structure():
    lines = article_content.extract_text(PAGE).split("\n")
    assert lines[0] == "## Rust 1.99"
    assert "## How to upgrade" in lines
    assert "- Run rustup" in lines
    assert "rustup update" in lines
    assert not any("Menu" in line or "Other post" in line for line in lines)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("html", "readable"),
    [
        (PAGE, True),
        (PAGE.replace("<h2>", '<div class="paywall-box"></div><h2>'), False),
        ("<html><body><p>Teaser</p></body></html>", False),
        (None, False),
    ],
)
async def test_fetch_content_refuses_teasers(html, readable):
    with patch.object(article_content, "_download", AsyncMock(return_value=html)):
        assert bool(await article_content.fetch_content("https://example.com")) is readable


@pytest.mark.asyncio
async def test_redirects_to_private_addresses_are_not_followed():
    def redirect(request):
        assert request.url.host == "93.184.216.34", "must not reach the private address"
        return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})

    real_client = httpx.AsyncClient
    with patch.object(
        article_content.httpx,
        "AsyncClient",
        lambda **kw: real_client(transport=httpx.MockTransport(redirect)),
    ):
        assert await article_content._download("http://93.184.216.34/") is None


def test_excerpt_keeps_the_opening_and_what_was_asked():
    content = "\n".join(
        ["Opening line", *[f"filler {i} " * 20 for i in range(200)], "The hostUsers flag"]
    )
    text, partial = article_content.excerpt(content, "hostUsers 怎麼用", 400)
    assert partial
    assert text.startswith("Opening line")
    assert "The hostUsers flag" in text
    assert article_content.estimate_tokens(text) <= 450
    assert article_content.excerpt("short", "q", 400) == ("short", False)


def test_guide_is_checked_against_the_article():
    content = article_content.extract_text(PAGE)
    reading = article_reader._parse(json.dumps(REPLY), content, partial=False)
    guide = reading.guide
    assert guide.verdict == "Rust 1.99 編譯更快"  # empty praise removed
    assert guide.points == ["編譯快 12.5%", "用 rustup 升級"]  # 99.9% is not in the text
    assert guide.section == "How to upgrade"
    assert len(guide.prerequisites) == 3
    assert reading.depth == depth_index("guide", 3, 2, 5)

    invented = article_reader._parse(json.dumps({**REPLY, "section": "Nope"}), content, False)
    assert (invented.guide.section, invented.guide.section_reason) == (None, None)


def llm_replying(reply=None, error=None):
    message = SimpleNamespace(message=SimpleNamespace(content=json.dumps(reply)))
    call = AsyncMock(return_value=SimpleNamespace(choices=[message]), side_effect=error)
    return MagicMock(_call_groq=call)


@pytest.mark.asyncio
async def test_new_articles_are_read_once_and_filled_in():
    article = ArticleSchema(
        title="Rust 1.99",
        url="https://example.com/a",
        feed_id=uuid4(),
        feed_name="",
        category="Rust",
    )
    llm = llm_replying(REPLY)
    with (
        patch.object(
            article_reader,
            "fetch_content",
            AsyncMock(return_value=article_content.extract_text(PAGE)),
        ),
        patch.object(article_reader.background_pacer, "wait", AsyncMock()),
    ):
        await article_reader.read_articles(llm, [article])

    assert llm._call_groq.await_count == 1
    assert article.reading_guide["basis"] == "full"
    assert "12.5%" in article.ai_summary
    assert article.tinkering_index and article.content_type == "guide" and article.content


def client_with(row):
    client = MagicMock()
    table = client.table.return_value
    table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [row]
    return client, table


@pytest.mark.asyncio
async def test_a_stored_guide_costs_nothing():
    stored = {"basis": "full", "verdict": "V", "points": ["P"]}
    client, table = client_with({"title": "T", "reading_guide": stored})
    guide = await article_reader.get_guide(client, "a1")
    assert guide.verdict == "V"
    table.update.assert_not_called()


@pytest.mark.asyncio
async def test_unreadable_pages_are_remembered():
    client, table = client_with(
        {"title": "T", "url": "https://x", "content": None, "reading_guide": None}
    )
    with patch.object(article_reader, "fetch_content", AsyncMock(return_value=None)):
        guide = await article_reader.get_guide(client, "a1")
    assert guide.basis == "summary"
    assert table.update.call_args.args[0]["reading_guide"]["basis"] == "summary"


@pytest.mark.asyncio
async def test_no_quota_is_reported_and_nothing_is_stored():
    client, table = client_with(
        {"title": "T", "url": "https://x", "content": BODY, "reading_guide": None}
    )
    error = APIConnectionError(message="429", request=httpx.Request("POST", "https://x"))
    with (
        patch.object(article_reader, "LLMService", return_value=llm_replying(error=error)),
        pytest.raises(AIBusyError),
    ):
        await article_reader.get_guide(client, "a1")
    table.update.assert_not_called()


@pytest.mark.asyncio
async def test_a_page_that_is_down_is_tried_again_later():
    client, table = client_with(
        {"title": "T", "url": "https://x", "content": None, "reading_guide": None}
    )
    down = AsyncMock(side_effect=httpx.ConnectTimeout("slow"))
    with patch.object(article_content, "_download", down):
        guide = await article_reader.get_guide(client, "a1")
    assert guide.basis == "summary"
    table.update.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "temporary"), [(403, False), (404, False), (429, True), (503, True)]
)
async def test_only_some_errors_are_worth_retrying(status, temporary):
    request = httpx.Request("GET", "https://x")
    error = httpx.HTTPStatusError("e", request=request, response=httpx.Response(status))
    with patch.object(article_content, "_download", AsyncMock(side_effect=error)):
        if temporary:
            with pytest.raises(article_content.PageUnreachableError):
                await article_content.fetch_content("https://x")
        else:
            assert await article_content.fetch_content("https://x") is None


def test_a_guide_with_only_invented_figures_is_refused():
    reply = {**REPLY, "points": ["記憶體少 99.9%"]}
    with pytest.raises(ValueError, match="figures"):
        article_reader._parse(json.dumps(reply), article_content.extract_text(PAGE), False)


def recent(count):
    client = MagicMock()
    query = client.table.return_value.select.return_value.is_.return_value.gte.return_value
    query.order.return_value.limit.return_value.execute.return_value.data = [
        {"id": f"a{i}"} for i in range(count)
    ]
    return client


@pytest.mark.asyncio
async def test_catching_up_stops_at_the_limit_not_counting_unreadable_pages():
    full = article_reader.ReadingGuide(verdict="V", points=["P"])
    unreadable = article_reader.ReadingGuide(basis="summary")
    get_guide = AsyncMock(side_effect=[full, unreadable, full, full])
    with patch.object(article_reader, "get_guide", get_guide):
        assert await article_reader.read_recent_articles(recent(8), limit=2) == 2
    assert get_guide.await_count == 3


@pytest.mark.asyncio
async def test_catching_up_stops_when_the_quota_is_used_up():
    get_guide = AsyncMock(side_effect=AIBusyError())
    with patch.object(article_reader, "get_guide", get_guide):
        assert await article_reader.read_recent_articles(recent(8)) == 0
    assert get_guide.await_count == 1
