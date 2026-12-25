"""What changed in the technologies a user runs: support ending, attacked flaws, releases.

Facts come from public lists, never from a model:
- endoflife.date: versions and support dates of about 500 products
- GitHub release feeds: anything written as owner/repo, plus a few common tools
- CISA's list of vulnerabilities known to be exploited

The user's list is kept in user_profiles.preferred_topics as "Name" or "Name 1.2".
"""

import asyncio
import re
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal
from xml.etree import ElementTree

import httpx
from pydantic import BaseModel, field_validator

from app.core.logger import get_logger

logger = get_logger(__name__)

MAX_ITEMS = 20
NEW_DAYS = 14
EOL_SOON_DAYS = 90
EXPLOITED_DAYS = 60
MAX_ARTICLES = 3

_CATALOG_URL = "https://endoflife.date/api/v1/products"
_EXPLOITED_URL = (
    "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
)
# Common tools that endoflife.date does not list
_GITHUB = {
    "k3s": "k3s-io/k3s",
    "fastapi": "fastapi/fastapi",
    "cloudflared": "cloudflare/cloudflared",
    "cloudflaretunnel": "cloudflare/cloudflared",
    "ollama": "ollama/ollama",
    "vllm": "vllm-project/vllm",
    "langchain": "langchain-ai/langchain",
    "pydantic": "pydantic/pydantic",
    "vite": "vitejs/vite",
    "helm": "helm/helm",
    "uv": "astral-sh/uv",
}
_REPO = re.compile(r"^[\w.-]+/[\w.-]+$")
_PRERELEASE = re.compile(
    r"(?<![a-z])(rc|alpha|beta|dev|canary|nightly|preview|pre)[-.]?\d*", re.IGNORECASE
)
_ATOM = "{http://www.w3.org/2005/Atom}"


class StackAlert(BaseModel):
    # eol: no longer supported; exploited: attackers are using a flaw in it
    kind: Literal["exploited", "eol", "eol_soon", "release"]
    label: str
    date: date
    url: str | None = None
    # Of a release: more than a patch
    major: bool = False


class StackArticle(BaseModel):
    id: str
    title: str
    url: str
    point: str | None


class StackItem(BaseModel):
    name: str
    # False when none of the sources know this name, so silence means nothing
    known: bool = False
    latest: str | None = None
    alerts: list[StackAlert] = []
    articles: list[StackArticle] = []


class StackUpdate(BaseModel):
    items: list[str]

    @field_validator("items")
    @classmethod
    def _tidy(cls, items: list[str]) -> list[str]:
        names = [" ".join(item.split())[:60] for item in items]
        unique = list({name.casefold(): name for name in names if name}.values())
        if len(unique) > MAX_ITEMS:
            raise ValueError(f"At most {MAX_ITEMS} technologies")
        return unique


# ---- public sources, remembered for a few hours

_cache: dict[str, tuple[float, Any]] = {}
_CACHE_S = 6 * 3600


async def _cached(key: str, load: Callable[[], Awaitable[Any]]) -> Any:
    """The loaded value; the old one, or None, when loading fails."""
    saved_at, value = _cache.get(key, (float("-inf"), None))
    if time.monotonic() - saved_at < _CACHE_S:
        return value
    try:
        value = await load()
    except Exception as exc:
        logger.warning("Could not load technology data", source=key, error=str(exc))
        # Try again soon rather than on every request
        _cache[key] = (time.monotonic() - _CACHE_S + 300, value)
        return value
    _cache[key] = (time.monotonic(), value)
    return value


async def _get(url: str) -> httpx.Response:
    async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
        response = await client.get(url)
        response.raise_for_status()
        return response


async def catalog() -> list[dict[str, Any]]:
    async def load() -> list[dict[str, Any]]:
        return [
            {"name": p["name"], "label": p["label"], "aliases": p["aliases"]}
            for p in (await _get(f"{_CATALOG_URL}/")).json()["result"]
        ]

    return await _cached("catalog", load) or []


async def _product(name: str) -> dict[str, Any] | None:
    async def load() -> dict[str, Any]:
        return (await _get(f"{_CATALOG_URL}/{name}/")).json()["result"]

    return await _cached(f"product:{name}", load)


async def _github_releases(repo: str) -> list[dict[str, Any]] | None:
    async def load() -> list[dict[str, Any]]:
        root = ElementTree.fromstring((await _get(f"https://github.com/{repo}/releases.atom")).text)
        releases = []
        for entry in root.iter(f"{_ATOM}entry"):
            link = entry.find(f"{_ATOM}link")
            url = link.get("href", "") if link is not None else ""
            tag = httpx.URL(url).path.rsplit("/", 1)[-1]
            releases.append(
                {"name": tag, "date": (entry.findtext(f"{_ATOM}updated") or "")[:10], "url": url}
            )
        return releases

    return await _cached(f"github:{repo}", load)


async def _exploited() -> list[dict[str, Any]]:
    async def load() -> list[dict[str, Any]]:
        since = (_today() - timedelta(days=EXPLOITED_DAYS)).isoformat()
        rows = (await _get(_EXPLOITED_URL)).json()["vulnerabilities"]
        return [row for row in rows if row["dateAdded"] >= since]

    return await _cached("exploited", load) or []


# ---- matching


def _today() -> date:
    return datetime.now(UTC).date()


def _plain(name: str) -> str:
    return re.sub(r"[^a-z0-9+#]", "", name.lower())


def split_version(item: str) -> tuple[str, str | None]:
    """ "Kubernetes 1.36" is the product and the version in use."""
    match = re.match(r"^(.*?\S)[\s@]+v?(\d[\w.]*)$", item)
    return (match[1], match[2]) if match else (item, None)


def find_product(name: str, products: list[dict[str, Any]]) -> dict[str, Any] | None:
    wanted = _plain(name)
    if not wanted:
        return None
    starts = []
    for product in products:
        names = [_plain(n) for n in (product["name"], product["label"], *product["aliases"])]
        if wanted in names:
            return product
        if len(wanted) >= 4 and any(n.startswith(wanted) for n in names):
            starts.append(product)
    # "Proxmox" and "Docker" mean the main product of that name.
    preferred = {"proxmox": "proxmox-ve", "docker": "docker-engine"}.get(wanted)
    if preferred:
        return next((p for p in starts if p["name"] == preferred), None)
    return starts[0] if len(starts) == 1 else None


def mentions(text: str, names: list[str]) -> bool:
    """Whether the text names the technology as a whole word."""
    for name in names:
        if len(_plain(name)) < 3:
            continue  # "Go" and "C" are too common to look for
        flags = 0 if len(name) == 3 else re.IGNORECASE
        if re.search(rf"(?<![\w.-]){re.escape(name)}(?![\w-])", text, flags | re.ASCII):
            return True
    return False


def _same_line(cycle: str, version: str) -> bool:
    """Whether version 1.36.2 or 1 belongs to the release line 1.36."""
    return f"{cycle}.".startswith(f"{version}.") or f"{version}.".startswith(f"{cycle}.")


def _release_alert(name: str, released: str, url: str | None, major: bool) -> StackAlert | None:
    day = date.fromisoformat(released)
    if not _today() - timedelta(days=NEW_DAYS) <= day <= _today():
        return None
    return StackAlert(kind="release", label=name, date=day, url=url, major=major)


def _is_patch(version: str) -> bool:
    numbers = re.findall(r"\d+", version.split("+")[0].split("-")[0])
    return len(numbers) >= 3 and int(numbers[2]) > 0


def product_status(product: dict[str, Any], version: str | None) -> tuple[str, list[StackAlert]]:
    """The newest version, and what the user should know about theirs."""
    releases = product["releases"]
    newest = releases[0]
    latest = (newest.get("latest") or {}).get("name") or newest["name"]
    alerts: list[StackAlert] = []
    mine = next((r for r in releases if version and _same_line(r["name"], version)), None)

    if mine and (ends := mine.get("eolFrom")):
        day = date.fromisoformat(ends)
        if day <= _today() + timedelta(days=EOL_SOON_DAYS):
            kind: Literal["eol", "eol_soon"] = "eol" if day <= _today() else "eol_soon"
            url = (product.get("links") or {}).get("html")
            alerts.append(StackAlert(kind=kind, label=mine["name"], date=day, url=url))

    for release in [mine] if mine and mine is not newest else [newest]:
        build = release.get("latest") or {}
        if build.get("name") and build.get("date"):
            new_line = release.get("releaseDate") == build["date"]
            alert = _release_alert(build["name"], build["date"], build.get("link"), new_line)
            # Not news to somebody already on it
            if alert and build["name"] != version:
                alerts.append(alert)
    if mine and mine is not newest and newest.get("releaseDate"):
        alert = _release_alert(
            latest, newest["releaseDate"], (newest.get("latest") or {}).get("link"), True
        )
        if alert:
            alerts.append(alert)
    return latest, alerts


def _exploited_alerts(names: list[str], rows: list[dict[str, Any]]) -> list[StackAlert]:
    return [
        StackAlert(
            kind="exploited",
            label=row["cveID"],
            date=date.fromisoformat(row["dateAdded"]),
            url=f"https://nvd.nist.gov/vuln/detail/{row['cveID']}",
        )
        for row in rows
        if mentions(f"{row['vendorProject']} {row['product']}", names)
    ]


def _article(row: dict[str, Any]) -> StackArticle:
    guide = row.get("reading_guide") or {}
    return StackArticle(
        id=row["id"],
        title=row["title"],
        url=row["url"],
        point=guide.get("verdict") or row.get("actionable_takeaway"),
    )


def _names_in(row: dict[str, Any]) -> str:
    guide = row.get("reading_guide") or {}
    return " ".join([row["title"], guide.get("verdict") or "", *(guide.get("points") or [])])


async def _check(
    item: str,
    products: list[dict[str, Any]],
    exploited: list[dict[str, Any]],
    articles: list[dict[str, Any]],
) -> StackItem:
    name, version = split_version(item)
    result = StackItem(name=item)
    names = [name]

    entry = find_product(name, products)
    repo = name if _REPO.match(name) else _GITHUB.get(_plain(name))
    if entry:
        names += [entry["label"], *entry["aliases"]]
        if product := await _product(entry["name"]):
            result.known = True
            result.latest, result.alerts = product_status(product, version)
    elif repo:
        names.append(repo.split("/")[1])
        releases = await _github_releases(repo)
        stable = [r for r in releases or [] if not _PRERELEASE.search(r["name"])]
        if stable:
            newest = stable[0]
            result.known = True
            result.latest = newest["name"]
            major = not _is_patch(newest["name"])
            if alert := _release_alert(newest["name"], newest["date"], newest["url"], major):
                result.alerts.append(alert)

    result.alerts = _exploited_alerts(names, exploited) + result.alerts
    found = [row for row in articles if mentions(_names_in(row), names)]
    result.articles = [_article(row) for row in found[:MAX_ARTICLES]]
    return result


# ---- the user's list


def get_items(client: Any, user_id: str) -> list[str]:
    rows = (
        client.table("user_profiles").select("preferred_topics").eq("user_id", user_id).execute()
    ).data
    return (rows[0].get("preferred_topics") or []) if rows else []


def save_items(client: Any, user_id: str, items: list[str]) -> None:
    client.table("user_profiles").upsert(
        {"user_id": user_id, "preferred_topics": items}, on_conflict="user_id"
    ).execute()


def _recent_articles(client: Any) -> list[dict[str, Any]]:
    since = datetime.now(UTC) - timedelta(days=NEW_DAYS)
    return (
        client.table("articles")
        .select("id, title, url, actionable_takeaway, reading_guide")
        .gte("published_at", since.isoformat())
        .order("published_at", desc=True)
        .limit(400)
        .execute()
    ).data


async def get_stack(client: Any, user_id: str) -> list[StackItem]:
    """Each technology of the user, those needing attention first."""
    items = await asyncio.to_thread(get_items, client, user_id)
    if not items:
        return []
    products, exploited, articles = await asyncio.gather(
        catalog(), _exploited(), asyncio.to_thread(_recent_articles, client)
    )
    checked = await asyncio.gather(*(_check(item, products, exploited, articles) for item in items))
    urgency = {"exploited": 0, "eol": 1, "eol_soon": 2, "release": 3}

    def order(item: StackItem) -> int:
        return min((urgency[a.kind] for a in item.alerts), default=4 if item.articles else 5)

    return sorted(checked, key=order)


# ---- wording, for the chat and direct messages

_WORDING = {
    "exploited": (
        "漏洞 {label} 已被實際攻擊（{date} 列入清單），請確認你的版本",
        "{label} is being exploited (listed {date}); check your version",
    ),
    "eol": (
        "已在 {date} 停止支援，不再有安全更新",
        "reached end of support on {date}; no more security updates",
    ),
    "eol_soon": (
        "將在 {date} 停止支援",
        "reaches end of support on {date}",
    ),
    "release": ("{date} 發布 {label}", "{label} was released on {date}"),
}


def describe(item: StackItem, alert: StackAlert, english: bool = False) -> str:
    text = _WORDING[alert.kind][english].format(label=alert.label, date=alert.date)
    if alert.url:
        text = f"[{text}]({alert.url})"
    # Support ends for the version in use; a release or a flaw has its own number.
    name = item.name if alert.kind in ("eol", "eol_soon") else split_version(item.name)[0]
    return f"**{name}** {text}"


def urgent(items: list[StackItem], since: date | None = None) -> list[tuple[StackItem, StackAlert]]:
    """Alerts worth a message: not mere patches and, with `since`, not already old news."""
    return [
        (item, alert)
        for item in items
        for alert in item.alerts
        if (alert.kind != "release" or alert.major)
        and (since is None or since <= alert.date <= _today())
    ]
