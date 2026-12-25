"""What changed in the technologies a user runs: support ending, attacked flaws, releases.

Facts come from public lists, never from a model:
- endoflife.date: versions and support dates of about 500 products
- GitHub release feeds: anything written as owner/repo, plus a few common tools
- CISA's list of vulnerabilities known to be exploited

The user's list is kept in user_profiles.preferred_topics as "Name" or "Name 1.2", and
the alerts they have dealt with in user_profiles.interaction_patterns.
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
EXPLOITED_DAYS = 365
MAX_DISMISSED = 200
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
    "litellm": "BerriAI/litellm",
}
# Distributions of another product: same versions, same support dates
_FOLLOWS = {
    "k3s": "kubernetes",
    "k0s": "kubernetes",
    "rke2": "kubernetes",
    "microk8s": "kubernetes",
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
    # When support ends: the newest versions that are still supported
    supported: list[str] = []
    # Of flaws under attack: the earlier ones in the same product
    also: list[str] = []
    # Identifies the alert when the user says it is dealt with
    id: str = ""
    dismissed: bool = False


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


def _line(product: dict[str, Any], version: str | None) -> dict[str, Any] | None:
    """The release line the user is on."""
    if not version:
        return None
    return next((r for r in product["releases"] if _same_line(r["name"], version)), None)


def support_alert(product: dict[str, Any], version: str | None) -> StackAlert | None:
    """When support for the version in use has ended or soon will."""
    mine = _line(product, version)
    if not mine or not mine.get("eolFrom"):
        return None
    day = date.fromisoformat(mine["eolFrom"])
    if day > _today() + timedelta(days=EOL_SOON_DAYS):
        return None
    return StackAlert(
        kind="eol" if day <= _today() else "eol_soon",
        label=mine["name"],
        date=day,
        url=(product.get("links") or {}).get("html"),
        supported=[
            r["name"] for r in product["releases"] if r.get("isMaintained") and r is not mine
        ][:3],
    )


def product_status(product: dict[str, Any], version: str | None) -> tuple[str, list[StackAlert]]:
    """The newest build of the user's version, and what they should know about it."""
    newest = product["releases"][0]
    mine = _line(product, version)
    current = (mine or newest).get("latest") or {}
    latest = current.get("name") or (mine or newest)["name"]
    support = support_alert(product, version)
    alerts = [support] if support else []

    for release in [mine] if mine and mine is not newest else [newest]:
        build = release.get("latest") or {}
        if build.get("name") and build.get("date"):
            new_line = release.get("releaseDate") == build["date"]
            alert = _release_alert(build["name"], build["date"], build.get("link"), new_line)
            # Not news to somebody already on it
            if alert and build["name"] != version:
                alerts.append(alert)
    if mine and mine is not newest and newest.get("releaseDate"):
        build = newest.get("latest") or {}
        alert = _release_alert(
            build.get("name") or newest["name"], newest["releaseDate"], build.get("link"), True
        )
        if alert:
            alerts.append(alert)
    return latest, alerts


def _exploited_alert(names: list[str], rows: list[dict[str, Any]]) -> StackAlert | None:
    """One alert for all flaws of a product, or a single product would fill the list."""
    found = [row for row in rows if mentions(f"{row['vendorProject']} {row['product']}", names)]
    if not found:
        return None
    newest, *earlier = sorted(found, key=lambda row: row["dateAdded"], reverse=True)
    return StackAlert(
        kind="exploited",
        label=newest["cveID"],
        date=date.fromisoformat(newest["dateAdded"]),
        url=f"https://nvd.nist.gov/vuln/detail/{newest['cveID']}",
        also=[row["cveID"] for row in earlier],
    )


def _article(row: dict[str, Any]) -> StackArticle:
    guide = row.get("reading_guide") or {}
    return StackArticle(
        id=row["id"],
        title=row["title"],
        url=row["url"],
        point=guide.get("verdict") or row.get("actionable_takeaway"),
    )


def related_names(name: str) -> list[str]:
    """What to look for in articles: k3s users care about Kubernetes."""
    follows = _FOLLOWS.get(_plain(name))
    return [name, follows.capitalize()] if follows else [name]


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

    follows = _FOLLOWS.get(_plain(name))
    if follows and version and (product := await _product(follows)):
        if alert := support_alert(product, version):
            result.alerts.append(alert)
    entry = find_product(name, products)
    repo = name if _REPO.match(name) else _GITHUB.get(_plain(name))
    if entry:
        names += [entry["label"], *entry["aliases"]]
        if product := await _product(entry["name"]):
            result.known = True
            result.latest, alerts = product_status(product, version)
            result.alerts += alerts
    elif repo:
        names.append(repo.split("/")[1])
        releases = await _github_releases(repo)
        stable = [r for r in releases or [] if not _PRERELEASE.search(r["name"])]
        own_line = [r for r in stable if version and _same_line(version, r["name"].lstrip("v"))]
        if stable:
            newest = (own_line or stable)[0]
            result.known = True
            result.latest = newest["name"]
            major = not _is_patch(newest["name"])
            if alert := _release_alert(newest["name"], newest["date"], newest["url"], major):
                result.alerts.append(alert)

    if flaws := _exploited_alert(names, exploited):
        result.alerts.insert(0, flaws)
    for alert in result.alerts:
        alert.id = f"{item}|{alert.kind}|{alert.label}"
    names += related_names(name)
    found = [row for row in articles if mentions(_names_in(row), names)]
    result.articles = [_article(row) for row in found[:MAX_ARTICLES]]
    return result


# ---- the user's list


def _profile(client: Any, user_id: str) -> dict[str, Any]:
    rows = (
        client.table("user_profiles")
        .select("preferred_topics, interaction_patterns")
        .eq("user_id", user_id)
        .execute()
    ).data
    return rows[0] if rows else {}


def get_items(client: Any, user_id: str) -> list[str]:
    return _profile(client, user_id).get("preferred_topics") or []


def dismiss(client: Any, user_id: str, alert_id: str, dismissed: bool) -> None:
    """Remember that the user has dealt with an alert, or take that back."""
    patterns = _profile(client, user_id).get("interaction_patterns") or {}
    ids = [i for i in patterns.get("dismissed_alerts", []) if i != alert_id]
    if dismissed:
        ids = [*ids, alert_id][-MAX_DISMISSED:]
    client.table("user_profiles").upsert(
        {"user_id": user_id, "interaction_patterns": {**patterns, "dismissed_alerts": ids}},
        on_conflict="user_id",
    ).execute()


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
    profile = await asyncio.to_thread(_profile, client, user_id)
    items = profile.get("preferred_topics") or []
    if not items:
        return []
    dismissed = set((profile.get("interaction_patterns") or {}).get("dismissed_alerts", []))
    products, exploited, articles = await asyncio.gather(
        catalog(), _exploited(), asyncio.to_thread(_recent_articles, client)
    )
    checked = await asyncio.gather(*(_check(item, products, exploited, articles) for item in items))
    for item in checked:
        for alert in item.alerts:
            alert.dismissed = alert.id in dismissed
    urgency = {"exploited": 0, "eol": 1, "eol_soon": 2, "release": 3}

    def order(item: StackItem) -> int:
        open_alerts = [urgency[a.kind] for a in item.alerts if not a.dismissed]
        return min(open_alerts, default=4 if item.articles else 5)

    return sorted(checked, key=order)


# ---- wording, for the chat and direct messages

_WORDING = {
    "exploited": (
        "漏洞 {label} 已被實際攻擊（{date} 列入清單），請確認你的版本",
        "{label} is being exploited (listed {date}); check your version",
    ),
    "eol": (
        "原廠已在 {date} 停止支援",
        "reached end of support on {date}",
    ),
    "eol_soon": (
        "原廠將在 {date} 停止支援",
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
    if alert.supported:
        versions = ", ".join(alert.supported) if english else "、".join(alert.supported)
        text += f" (still supported: {versions})" if english else f"（仍受支援：{versions}）"
    if alert.also:
        listed = ", ".join(alert.also) if english else "、".join(alert.also)
        text += f" (also {listed})" if english else f"（還有 {listed}）"
    return f"**{name}** {text}"


def news(items: list[StackItem], days: int) -> list[tuple[StackItem, StackAlert]]:
    """Alerts worth a message: what became news in the last `days` days, without mere
    patches and what the user has dealt with."""
    since = _today() - timedelta(days=days)

    def became_news(alert: StackAlert) -> bool:
        if alert.kind != "eol_soon":
            return since < alert.date <= _today()
        # Once when it comes within sight, and twice more as it gets close
        reminders = [alert.date - timedelta(days=n) for n in (EOL_SOON_DAYS, 30, 7)]
        return any(since < day <= _today() for day in reminders)

    return [
        (item, alert)
        for item in items
        for alert in item.alerts
        if not alert.dismissed and (alert.kind != "release" or alert.major) and became_news(alert)
    ]
