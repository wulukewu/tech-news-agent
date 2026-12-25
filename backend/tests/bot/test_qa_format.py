from types import SimpleNamespace

from app.bot.utils.qa_format import append_sources, chunk_content

ARTICLES = [
    SimpleNamespace(title="First [draft]", url="https://e.com/1"),
    SimpleNamespace(title="Second", url="https://e.com/2"),
    SimpleNamespace(title="Third", url="https://e.com/3"),
]


def test_only_cited_articles_are_listed():
    text = append_sources("Claim [1]. Another [2, 3].", ARTICLES[:2])
    assert text.endswith(
        "**參考來源**\n[1] [First draft](<https://e.com/1>)\n[2] [Second](<https://e.com/2>)"
    )


def test_answer_without_valid_citation_is_unchanged():
    assert append_sources("No sources.", ARTICLES) == "No sources."
    assert append_sources("Unknown [9].", ARTICLES) == "Unknown [9]."


def test_chunks_split_at_line_breaks_and_keep_all_text():
    lines = [f"line {i} " + "x" * 40 for i in range(20)]
    chunks = chunk_content("\n".join(lines), max_len=100)
    assert all(len(c) <= 100 for c in chunks)
    assert "\n".join(chunks) == "\n".join(lines)


def test_long_line_is_hard_split():
    assert chunk_content("a" * 250, max_len=100) == ["a" * 100, "a" * 100, "a" * 50]
