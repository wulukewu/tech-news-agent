"""Get the readable text of an article from its web page."""

import re
from urllib.parse import urljoin, urlsplit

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
# Shorter posts mostly point to something else, which is what the reader is after.
_LINK_POST_CHARS = 1500
_MIN_LINK_POST_CHARS = 200
# With more links than this it is a list of news, not a post about one thing.
_MAX_LINKS = 8
# Need a login, have no text, or are only background
_SKIPPED_HOSTS = (
    "x.com",
    "twitter.com",
    "linkedin.com",
    "facebook.com",
    "youtube.com",
    "youtu.be",
    "wikipedia.org",
    "gist.github.com",
)
_LINKED = "## 連結的原文："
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

    A short post that points to something else is followed by the text it points to.
    None when there is no readable article. Raises PageUnreachableError when the page
    could not be loaded for now.
    """
    html = await _load(url)
    if not html:
        return None
    root = _article_root(html, url)
    text = _to_text(root)
    # Only the opening is shown, which reads like a whole article to the model.
    if len(text) < _PAYWALL_TEASER_CHARS and _PAYWALL.search(html):
        return None
    if len(text) >= _LINK_POST_CHARS:
        return text
    links = _outside_links(root, url)
    if 0 < len(links) <= _MAX_LINKS:
        for link in [link for link in links if not _is_skipped(link)][:2]:
            try:
                linked = await _load(link)
            except PageUnreachableError:
                continue
            linked_text = _to_text(_article_root(linked, link)) if linked else ""
            if len(linked_text) >= MIN_CONTENT_CHARS and not (
                len(linked_text) < _PAYWALL_TEASER_CHARS and _PAYWALL.search(linked or "")
            ):
                return f"{text}\n{_LINKED}{link}\n{linked_text}"[:MAX_CONTENT_CHARS]
        # The post itself is all there is, e.g. a quote with its source.
        if len(text) >= _MIN_LINK_POST_CHARS:
            return text
    return text if len(text) >= MIN_CONTENT_CHARS else None


def linked_url(content: str) -> str | None:
    """Address of the page that was read along with a short post."""
    match = re.search(rf"^{re.escape(_LINKED)}(\S+)$", content, flags=re.MULTILINE)
    return match[1] if match else None


async def _load(url: str) -> str | None:
    try:
        return await _download(url)
    except Exception as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
        if isinstance(exc, httpx.TransportError) or status == 429 or (status or 0) >= 500:
            raise PageUnreachableError(url) from exc
        logger.info("Article page could not be loaded", url=url, error=str(exc))
        return None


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


def extract_text(html: str, url: str = "") -> str:
    return _to_text(_article_root(html, url))


def _article_root(html: str, url: str) -> Tag:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(_NOISE_TAGS):
        tag.decompose()
    for tag in soup.find_all(attrs={"class": True}):
        if not tag.decomposed and _is_noise(tag):
            tag.decompose()
    for tag in soup.find_all(["ul", "ol"]):
        if not tag.decomposed and _is_site_menu(tag, url):
            tag.decompose()

    candidates = [*soup.find_all("article"), *soup.find_all("main"), *soup.find_all(role="main")]
    root = max(candidates, key=lambda tag: len(tag.get_text()), default=None)
    if root is None or len(root.get_text(strip=True)) < _MIN_LINK_POST_CHARS:
        root = soup.body or soup
    return root


def _to_text(root: Tag) -> str:
    lines: list[str] = []
    for tag in root.find_all(_BLOCKS):
        if tag.find_parent(_BLOCKS):
            continue  # already part of the block around it
        text = tag.get_text("\n" if tag.name == "pre" else " ").strip()
        if tag.name != "pre":
            text = " ".join(text.split())
        if not text or (lines and lines[-1].endswith(text)):
            continue
        is_heading = tag.name in ("h1", "h2", "h3", "h4")
        if is_heading and len(lines) > 1 and lines[-1].startswith("## "):
            lines.pop()  # nothing was left under it
        lines.append(("## " if is_heading else "- " if tag.name == "li" else "") + text)
    if len(lines) > 1 and lines[-1].startswith("## "):
        lines.pop()
    return "\n".join(lines)[:MAX_CONTENT_CHARS]


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").removeprefix("www.")


def _outside_links(root: Tag, url: str) -> list[str]:
    """Links in the text to other sites, in order."""
    found: dict[str, None] = {}
    for block in root.find_all(_BLOCKS):
        for anchor in block.find_all("a", href=True):
            link = urljoin(url, str(anchor["href"])).split("#")[0]
            if link.startswith("http") and _host(link) != _host(url):
                found[link] = None
    return list(found)


def _is_skipped(link: str) -> bool:
    host = _host(link)
    return any(host == name or host.endswith(f".{name}") for name in _SKIPPED_HOSTS)


def _is_site_menu(tag: Tag, url: str) -> bool:
    """A list of links within the site: recent posts, archives, related pages."""
    items = tag.find_all("li")
    if len(items) < 3:
        return False
    inside = sum(
        len(a.get_text(strip=True))
        for a in tag.find_all("a", href=True)
        if _host(urljoin(url, str(a["href"]))) == _host(url)
    )
    return inside >= 0.5 * len(tag.get_text(strip=True))


def _is_noise(tag: Tag) -> bool:
    # A page wrapper can be called "has-sidebar"; only drop small pieces around the article.
    if tag.name in ("html", "body", "main", "article") or tag.find(["main", "article"]):
        return False
    names = " ".join(tag.get("class") or [])
    return bool(_NOISE_NAMES.search(names.replace("_", "-"))) and len(tag.get_text()) < 3000


def headings(content: str) -> list[str]:
    return [
        line[3:]
        for line in content.split("\n")
        if line.startswith("## ") and not line.startswith(_LINKED)
    ]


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
