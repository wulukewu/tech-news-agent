"""Formatting of QA answers for Discord."""

from __future__ import annotations

import re
from typing import Any

DISCORD_CHAR_LIMIT = 2000

_CITATION_RE = re.compile(r"\[(\d{1,2}(?:\s*[,、]\s*\d{1,2})*)\]")


def append_sources(answer: str, articles: list[Any]) -> str:
    """List the title and link behind every [n] cited in ``answer``."""
    cited = {
        int(number)
        for group in _CITATION_RE.findall(answer)
        for number in re.split(r"\s*[,、]\s*", group)
    }
    lines = []
    for number, article in enumerate(articles, start=1):
        if number not in cited or not article.url:
            continue
        title = re.sub(r"[\[\]]", "", article.title).strip()[:100].strip() or article.url
        # <url> suppresses Discord's link preview cards.
        lines.append(f"[{number}] [{title}](<{article.url}>)")
    if not lines:
        return answer
    return f"{answer}\n\n**參考來源**\n" + "\n".join(lines)


def chunk_content(content: str, max_len: int = DISCORD_CHAR_LIMIT) -> list[str]:
    """Split at line breaks where possible so links are not cut in half."""
    chunks: list[str] = []
    remaining = content
    while len(remaining) > max_len:
        cut = remaining.rfind("\n", 1, max_len + 1)
        if cut == -1:
            cut = max_len
        chunks.append(remaining[:cut])
        remaining = remaining[cut:].removeprefix("\n")
    if remaining:
        chunks.append(remaining)
    return chunks
