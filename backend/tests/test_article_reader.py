"""Reading articles for the user: page text, the guide, and what gets stored."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from openai import APIConnectionError

from app.core.ai_busy import AIBusyError
from app.schemas.article import ArticleSchema, current_guide, trusted_summary
from app.services import article_content, article_reader
from app.services.article_depth import depth_index

BODY = "Rust 1.99 makes builds 12.5% faster. " * 40
PAGE = f"""<html><body><nav>Menu</nav><div class="has-sidebar"><article class="newsletter-post">
<h1>Rust 1.99</h1><p>{BODY}</p><h2>How to upgrade</h2><ul><li>Run <b>rustup</b></li></ul>
<pre>rustup update\n  stable</pre><div class="related-posts"><p>Other post</p></div></article></div></body></html>"""

REPLY = {
    "verdict": "Rust 1.99 編譯更快，值得關注",
    "points": [
        {"text": "1. 編譯快 12.5%", "quote": "Rust 1.99 makes builds 12.5% faster."},
        {"text": "記憶體少 99.9%", "quote": "Rust 1.99 makes builds 12.5% faster."},
        {"text": "會影響採購成本", "quote": "This changes what companies pay for hardware."},
    ],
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
    # 99.9% is not in the text, and neither is the last quote.
    assert guide.points == ["編譯快 12.5%"]
    assert guide.quotes == ["Rust 1.99 makes builds 12.5% faster."]
    assert guide.section == "How to upgrade"
    assert len(guide.prerequisites) == article_reader.MAX_POINTS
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
    stored = {
        "basis": "full",
        "verdict": "V",
        "points": ["P"],
        "quotes": ["Q"],
        "version": article_reader.GUIDE_VERSION,
    }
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
    reply = {**REPLY, "points": REPLY["points"][1:]}
    with pytest.raises(ValueError, match="no point"):
        article_reader._parse(json.dumps(reply), article_content.extract_text(PAGE), False)


def recent(count):
    client = MagicMock()
    query = client.table.return_value.select.return_value.or_.return_value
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


@pytest.mark.parametrize(
    ("quote", "found"),
    [
        ("It saves a lot of work when you read data", "It saves a lot of work when you read data."),
        ("saves alot of work when you read data", "It saves a lot of work when you read data."),
        ("Reads drop to constant time in every case", None),
        ("read data", None),
        (
            "Something invented. It saves a lot of work when you read data.",
            "It saves a lot of work when you read data.",
        ),
    ],
)
def test_quotes_are_replaced_by_the_real_sentence(quote, found):
    content = "First line here.\nWe tried it. It saves a lot of work when you read data."
    assert article_reader._find_quote(quote, content) == found


@pytest.mark.asyncio
async def test_reading_an_old_article_replaces_its_guessed_summary():
    client, table = client_with(
        {"title": "T", "url": "https://x", "content": BODY, "reading_guide": None}
    )
    with patch.object(article_reader, "LLMService", return_value=llm_replying(REPLY)):
        await article_reader.get_guide(client, "a1")
    saved = table.update.call_args.args[0]
    assert "12.5%" in saved["ai_summary"]
    assert saved["tinkering_index"] and saved["reading_guide"]["quotes"]


@pytest.mark.parametrize(
    ("summary", "published", "guide", "shown"),
    [
        ("作者把鳥類照片放上部落格。", "2026-12-01T00:00:00Z", None, True),
        ("Kubernetes 可能不會再支援 cgroup v1，影響舊系統。", "2026-12-01", None, True),
        ("這篇文章可能探討 AI 趨勢。", "2026-12-01", None, False),
        ("由於缺乏具體內容，無法判斷細節。", None, None, False),
        # From when the model only saw the title: sounding sure means nothing
        ("這是結合 AI 的平台。", "2026-05-01", None, False),
        ("這是結合 AI 的平台。", "2026-05-01", {"basis": "summary"}, False),
        ("讀過之後寫的摘要。", "2026-05-01", {"verdict": "V"}, True),
        (None, None, None, False),
    ],
)
def test_made_up_summaries_are_not_shown(summary, published, guide, shown):
    assert bool(trusted_summary(summary, published, guide)) is shown


def test_guides_without_quotes_are_not_shown():
    assert current_guide({"basis": "full", "verdict": "V", "points": ["P"]}) is None
    assert current_guide({"basis": "full", "quotes": ["Q"]})
    assert current_guide({"basis": "summary"})


@pytest.mark.asyncio
async def test_unusable_replies_are_not_repeated_every_hour():
    client, table = client_with(
        {"title": "T", "url": "https://x", "content": BODY, "reading_guide": None}
    )
    with (
        patch.object(article_reader, "LLMService", return_value=llm_replying({"nonsense": 1})),
        patch.object(article_reader, "is_background", return_value=True),
        patch.object(article_reader.background_pacer, "wait", AsyncMock()),
    ):
        guide = await article_reader.get_guide(client, "a1")
    assert guide.basis == "summary"
    assert table.update.call_args.args[0]["reading_guide"]["basis"] == "summary"


@pytest.mark.asyncio
async def test_an_older_guide_is_remade_but_kept_when_the_ai_is_busy(monkeypatch):
    old = {"basis": "full", "verdict": "Old", "points": ["P"]}
    row = {"title": "T", "url": "https://x", "content": BODY, "reading_guide": old}
    client, table = client_with(row)
    # The page is gone by now, so the stored text is used.
    monkeypatch.setattr(article_reader, "fetch_content", AsyncMock(return_value=None))
    with patch.object(article_reader, "LLMService", return_value=llm_replying(REPLY)):
        assert (await article_reader.get_guide(client, "a1")).quotes
    table.update.reset_mock()
    error = APIConnectionError(message="429", request=httpx.Request("POST", "https://x"))
    with patch.object(article_reader, "LLMService", return_value=llm_replying(error=error)):
        assert (await article_reader.get_guide(client, "a1")).verdict == "Old"
    table.update.assert_not_called()


def test_a_guide_is_always_in_chinese():
    english = {"text": "Builds are faster", "quote": "Rust 1.99 makes builds 12.5% faster."}
    reply = {**REPLY, "verdict": "Rust builds faster", "points": [english, REPLY["points"][0]]}
    guide = article_reader._parse(
        json.dumps(reply), article_content.extract_text(PAGE), False
    ).guide
    assert guide.points == ["編譯快 12.5%"]
    assert guide.verdict == "編譯快 12.5%"


POST = f"""<html><body><main><h1>How I build plugins</h1>
<p>{"My process for shipping a plugin. " * 8}<a href="https://other.example/video">Video</a></p>
<h2>Recent articles</h2><ul>{"".join(f'<li><a href="/p{i}">Older post {i}</a> - 2026</li>' for i in range(30))}</ul>
</main></body></html>"""
LINKED = f"<html><body><article><h1>Transcript</h1><p>{'First we create the project. ' * 60}</p></article></body></html>"


async def fetch(pages):
    async def download(url):
        page = pages[url]
        if isinstance(page, Exception):
            raise page
        return page

    with patch.object(article_content, "_download", download):
        return await article_content.fetch_content("https://blog.example/post")


@pytest.mark.asyncio
async def test_a_short_post_is_read_with_what_it_links_to():
    text = await fetch({"https://blog.example/post": POST, "https://other.example/video": LINKED})
    assert "My process" in text
    assert "First we create the project." in text
    assert "Older post" not in text and "Recent articles" not in text
    assert article_content.linked_url(text) == "https://other.example/video"
    assert not any("other.example" in heading for heading in article_content.headings(text))


@pytest.mark.asyncio
async def test_a_short_post_still_counts_when_its_link_does_not_load():
    down = httpx.ConnectTimeout("slow")
    text = await fetch({"https://blog.example/post": POST, "https://other.example/video": down})
    assert "My process" in text
    assert article_content.linked_url(text) is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "links",
    [
        ["https://x.com/a", "https://www.youtube.com/watch?v=1", "https://en.wikipedia.org/wiki/B"],
        [f"https://news{i}.example/" for i in range(12)],  # a newsletter, not a link post
    ],
)
async def test_links_that_are_not_the_original_are_not_followed(links):
    anchors = "".join(f'<a href="{link}">Story</a> ' for link in links)
    page = f"<html><body><main><p>{'Short news of today. ' * 45}{anchors}</p></main></body></html>"
    text = await fetch({"https://blog.example/post": page})  # any other address raises KeyError
    assert text and article_content.linked_url(text) is None


def test_plain_words_are_kept_only_when_they_match_the_article():
    def plain(text):
        reply = json.dumps({**REPLY, "plain": text})
        return article_reader._parse(reply, article_content.extract_text(PAGE), False).guide.plain

    assert plain("像換了更快的印表機") == "像換了更快的印表機"
    assert plain("快了 80%") is None
    assert plain("A faster printer") is None


@pytest.mark.parametrize(
    ("heading", "title", "same"),
    [
        ("How I build plugins", "How I build plugins (Advent Day 25)", True),
        ("Getting started", "How I build plugins (Advent Day 25)", False),
        ("plugins", "How I build plugins (Advent Day 25)", False),
    ],
)
def test_the_title_is_not_a_section_worth_reading(heading, title, same):
    assert article_reader._same_name(heading, title) is same
