"""Get the readable text of an article from its web page."""

import re
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup, Tag

from app.core.logger import get_logger
from app.core.url_guard import classify_target
from app.services.web_scraper import _NOISE_TAGS, HEADERS

logger = get_logger(__name__)

# Shorter than this is a teaser, a paywall or a cookie notice, not an article.
MIN_CONTENT_CHARS = 800
MAX_CONTENT_CHARS = 60_000
_PAYWALL = re.compile(r"class=[\"'][^\"']*paywall", re.IGNORECASE)
_PAYWALL_TEASER_CHARS = 4000
_MAX_PAGE_BYTES = 4_000_000
_MAX_REDIRECTS = 5
_BLOCKS = ("h1", "h2", "h3", "h4", "p", "li", "pre", "blockquote", "td")
_NOISE_NAMES = re.compile(
    r"\b(comments?|related|share|social|newsletter|subscribe|cookie|promo|sidebar|breadcrumbs?)\b",
    re.IGNORECASE,
)


class PageUnreachableError(Exception):
    """The page did not load this time; trying again later may work."""


async def fetch_content(url: str) -> str | None:
    """The article as text, one block per line and headings marked with "## ".

    None when the page has no readable article. Raises PageUnreachableError when it
    could not be loaded for now.
    """
    try:
        html = await _download(url)
    except Exception as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        if isinstance(exc, httpx.TransportError) or status == 429 or (status or 0) >= 500:
            raise PageUnreachableError(url) from exc
        logger.info("Article page could not be loaded", url=url, error=str(exc))
        return None
    if not html:
        return None
    text = extract_text(html)
    # Only the opening is shown, which reads like a whole article to the model.
    if len(text) < _PAYWALL_TEASER_CHARS and _PAYWALL.search(html):
        return None
    return text if len(text) >= MIN_CONTENT_CHARS else None


async def _download(url: str) -> str | None:
    async with httpx.AsyncClient(timeout=12.0, headers=HEADERS) as client:
        for _ in range(_MAX_REDIRECTS + 1):
            # Checked at every hop, so a public page cannot redirect us inside.
            if not classify_target(url).allowed:
                return None
            async with client.stream("GET", url) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers["location"])
                    continue
                response.raise_for_status()
                if "html" not in response.headers.get("content-type", "").lower():
                    return None
                page = bytearray()
                async for chunk in response.aiter_bytes():
                    page += chunk
                    if len(page) > _MAX_PAGE_BYTES:
                        return None
                return page.decode(response.encoding or "utf-8", errors="replace")
    return None


def extract_text(html: str) -> str:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(_NOISE_TAGS):
        tag.decompose()
    for tag in soup.find_all(attrs={"class": True}):
        if not tag.decomposed and _is_noise(tag):
            tag.decompose()

    candidates = [*soup.find_all("article"), *soup.find_all("main"), *soup.find_all(role="main")]
    root = max(candidates, key=lambda tag: len(tag.get_text()), default=None)
    if root is None or len(root.get_text(strip=True)) < MIN_CONTENT_CHARS:
        root = soup.body or soup

    lines: list[str] = []
    for tag in root.find_all(_BLOCKS):
        if tag.find_parent(_BLOCKS):
            continue  # already part of the block around it
        text = tag.get_text("\n" if tag.name == "pre" else " ").strip()
        if tag.name != "pre":
            text = " ".join(text.split())
        if not text or (lines and lines[-1].endswith(text)):
            continue
        prefix = "## " if tag.name in ("h1", "h2", "h3", "h4") else "- " if tag.name == "li" else ""
        lines.append(prefix + text)
    return "\n".join(lines)[:MAX_CONTENT_CHARS]


def _is_noise(tag: Tag) -> bool:
    # A page wrapper can be called "has-sidebar"; only drop small pieces around the article.
    if tag.name in ("html", "body", "main", "article") or tag.find(["main", "article"]):
        return False
    names = " ".join(tag.get("class") or [])
    return bool(_NOISE_NAMES.search(names.replace("_", "-"))) and len(tag.get_text()) < 3000


def headings(content: str) -> list[str]:
    return [line[3:] for line in content.split("\n") if line.startswith("## ")]


def estimate_tokens(text: str) -> int:
    cjk = len(re.findall(r"[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]", text))
    return cjk + (len(text) - cjk) // 4 + 1


def excerpt(content: str, query: str, max_tokens: int) -> tuple[str, bool]:
    """The content, or the opening and the parts closest to the question when it is too long."""
    if estimate_tokens(content) <= max_tokens:
        return content, False
    lines = content.split("\n")
    words = {w.lower() for w in re.findall(r"[A-Za-z][\w.+#-]{2,}|[\u4e00-\u9fff]{2}", query)}

    def score(index: int) -> tuple[int, int]:
        text = lines[index].lower()
        return sum(word in text for word in words), -index

    chosen: set[int] = set()
    used = 0
    # A third for the opening, which says what the article is about.
    for index, line in enumerate(lines):
        used += estimate_tokens(line)
        if used > max_tokens // 3:
            used -= estimate_tokens(line)
            break
        chosen.add(index)
    for index in sorted(range(len(lines)), key=score, reverse=True):
        cost = estimate_tokens(lines[index])
        if index not in chosen and used + cost <= max_tokens:
            chosen.add(index)
            used += cost
    return "\n".join(lines[index] for index in sorted(chosen)), True
