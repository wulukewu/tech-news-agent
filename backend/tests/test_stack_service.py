"""What changed in the technologies a user runs."""

from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.services import stack_service as stack
from app.services.stack_service import StackAlert, StackItem, StackUpdate

TODAY = date(2026, 12, 25)
PRODUCTS = [
    {"name": "kubernetes", "label": "Kubernetes", "aliases": ["k8s"]},
    {"name": "proxmox-ve", "label": "Proxmox VE", "aliases": ["pve"]},
    {"name": "proxmox-backup", "label": "Proxmox Backup", "aliases": []},
    {"name": "nextjs", "label": "Next.js", "aliases": []},
    {"name": "go", "label": "Go", "aliases": ["golang"]},
]


def release(name, latest, built, eol=None, started="2026-01-01"):
    return {
        "name": name,
        "releaseDate": started,
        "eolFrom": eol,
        "isMaintained": eol is None or eol > "2026-12-25",
        "latest": {"name": latest, "date": built, "link": "https://x"},
    }


KUBERNETES = {
    "links": {"html": "https://endoflife.date/kubernetes"},
    "releases": [
        release("1.38", "1.38.0", "2026-12-16", "2028-02-28", started="2026-12-16"),
        release("1.37", "1.37.4", "2026-12-18", "2027-10-28"),
        release("1.35", "1.35.9", "2026-11-01", "2027-02-28"),
        release("1.3", "1.3.9", "2017-01-01", "2017-11-01"),
    ],
}


@pytest.fixture(autouse=True)
def _fixed(monkeypatch):
    monkeypatch.setattr(stack, "_today", lambda: TODAY)
    stack._cache.clear()
    yield
    stack._cache.clear()


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        ("Kubernetes 1.36", ("Kubernetes", "1.36")),
        ("Proxmox VE v8", ("Proxmox VE", "8")),
        ("Next.js", ("Next.js", None)),
        ("k3s", ("k3s", None)),
        ("honojs/hono", ("honojs/hono", None)),
    ],
)
def test_split_version(item, expected):
    assert stack.split_version(item) == expected


@pytest.mark.parametrize(
    ("name", "found"),
    [
        ("K8S", "kubernetes"),
        ("next.js", "nextjs"),
        ("Proxmox", "proxmox-ve"),
        ("nope", None),
        ("", None),
    ],
)
def test_find_product(name, found):
    product = stack.find_product(name, PRODUCTS)
    assert (product and product["name"]) == found


@pytest.mark.parametrize(
    ("version", "expected"),
    [
        (None, [("release", "1.38.0", True)]),
        ("1.38", [("release", "1.38.0", True)]),
        ("1.38.0", []),
        ("1.37", [("release", "1.37.4", False), ("release", "1.38.0", True)]),
        ("1.35", [("eol_soon", "1.35", False), ("release", "1.38.0", True)]),
        ("1.3", [("eol", "1.3", False), ("release", "1.38.0", True)]),
    ],
)
def test_product_status(version, expected):
    _, alerts = stack.product_status(KUBERNETES, version)
    assert [(a.kind, a.label, a.major) for a in alerts] == expected


def test_latest_is_that_of_the_version_in_use():
    assert stack.product_status(KUBERNETES, None)[0] == "1.38.0"
    assert stack.product_status(KUBERNETES, "1.35")[0] == "1.35.9"


@pytest.mark.parametrize(
    ("text", "names", "found"),
    [
        ("Trust the process", ["Rust"], False),
        ("Rust 1.99 is out", ["rust"], True),
        ("新版 Kubernetes 上線", ["Kubernetes"], True),
        ("Let's Go to production", ["Go"], False),
        ("The vue from here", ["Vue"], False),
        ("Vue 3.6", ["Vue"], True),
    ],
)
def test_mentions(text, names, found):
    assert stack.mentions(text, names) is found


ATOM = """<feed xmlns="http://www.w3.org/2005/Atom">
<entry><updated>2026-12-21T15:53:01Z</updated>
<link href="https://github.com/k3s-io/k3s/releases/tag/v1.38.0-rc3%2Bk3s1"/><title>rc</title></entry>
<entry><updated>2026-12-17T15:53:01Z</updated>
<link href="https://github.com/k3s-io/k3s/releases/tag/v1.37.4%2Bk3s1"/><title>stable</title></entry>
</feed>"""


def pages(url):
    if url.endswith("/products/"):
        return httpx.Response(200, json={"result": PRODUCTS})
    if url.endswith("/kubernetes/"):
        return httpx.Response(200, json={"result": KUBERNETES})
    if "github.com" in url:
        return httpx.Response(200, text=ATOM)
    rows = [
        {"vendorProject": "Rancher", "product": "k3s", "cveID": "CVE-2", "dateAdded": "2026-11-20"},
        {"vendorProject": "Rancher", "product": "k3s", "cveID": "CVE-1", "dateAdded": "2026-12-20"},
        {"vendorProject": "Rancher", "product": "k3s", "cveID": "CVE-0", "dateAdded": "2020-01-01"},
    ]
    return httpx.Response(200, json={"vulnerabilities": rows})


async def check(items, get):
    article = {"id": "a1", "title": "Kubernetes news", "url": "https://x", "reading_guide": None}
    with (
        patch.object(stack, "_get", get),
        patch.object(stack, "_profile", return_value={"preferred_topics": items}),
        patch.object(stack, "_recent_articles", return_value=[article]),
    ):
        return await stack.get_stack(MagicMock(), "u1")


@pytest.mark.asyncio
async def test_most_urgent_first_and_unknown_names_are_admitted():
    get = AsyncMock(side_effect=pages)
    items = await check(["mystery", "Kubernetes 1.38.0", "k3s"], get)
    assert [(i.name, i.known) for i in items] == [
        ("k3s", True),
        ("Kubernetes 1.38.0", True),
        ("mystery", False),
    ]
    assert [(a.kind, a.label) for a in items[0].alerts] == [
        ("exploited", "CVE-1"),
        ("release", "v1.37.4+k3s1"),  # not the release candidate
    ]
    assert items[0].alerts[0].also == ["CVE-2"]
    assert [a.title for a in items[1].articles] == ["Kubernetes news"]

    calls = get.await_count
    await check(["mystery", "Kubernetes 1.38.0", "k3s"], get)
    assert get.await_count == calls  # remembered


@pytest.mark.asyncio
async def test_sources_that_are_down_do_not_break_the_page():
    items = await check(["Kubernetes", "k3s"], AsyncMock(side_effect=httpx.ConnectError("down")))
    assert [(i.name, i.known, i.alerts) for i in items] == [
        ("Kubernetes", False, []),
        ("k3s", False, []),
    ]


def test_news_is_only_what_is_new_and_open():
    def alert(kind, day, **extra):
        return StackAlert(kind=kind, label="x", date=day, **extra)

    old = alert("eol", date(2026, 8, 1))
    ended = alert("eol", date(2026, 12, 22))
    in_sight = alert("eol_soon", date(2027, 3, 23))  # 88 days left
    known = alert("eol_soon", date(2027, 3, 1))  # 66 days left
    patch_release = alert("release", TODAY)
    release = alert("release", TODAY, major=True)
    done = alert("exploited", TODAY, dismissed=True)
    item = StackItem(name="k3s", alerts=[old, ended, in_sight, known, patch_release, release, done])
    assert [a for _, a in stack.news([item], days=7)] == [ended, in_sight, release]
    assert [a for _, a in stack.news([item], days=1)] == [release]


@pytest.mark.asyncio
async def test_k3s_follows_kubernetes_support():
    [item] = await check(["k3s 1.35"], AsyncMock(side_effect=pages))
    support = next(a for a in item.alerts if a.kind == "eol_soon")
    assert support.date == date(2027, 2, 28)
    assert support.supported == ["1.38", "1.37"]
    assert [a.title for a in item.articles] == ["Kubernetes news"]


@pytest.mark.asyncio
async def test_dismissed_alerts_are_marked_and_no_longer_urgent():
    profile = {
        "preferred_topics": ["k3s 1.35", "Kubernetes 1.38"],
        "interaction_patterns": {
            "dismissed_alerts": ["k3s 1.35|exploited|CVE-1", "k3s 1.35|eol_soon|1.35"]
        },
    }
    with (
        patch.object(stack, "_get", AsyncMock(side_effect=pages)),
        patch.object(stack, "_profile", return_value=profile),
        patch.object(stack, "_recent_articles", return_value=[]),
    ):
        items = await stack.get_stack(MagicMock(), "u1")
    k3s = next(i for i in items if i.name == "k3s 1.35")
    assert {a.kind for a in k3s.alerts if a.dismissed} == {"exploited", "eol_soon"}


def test_dismissing_keeps_the_other_settings():
    client = MagicMock()
    profile = {"interaction_patterns": {"other": 1, "dismissed_alerts": ["a"]}}
    with patch.object(stack, "_profile", return_value=profile):
        stack.dismiss(client, "u1", "b", True)
        stack.dismiss(client, "u1", "a", False)
    saved = [
        c.args[0]["interaction_patterns"] for c in client.table.return_value.upsert.call_args_list
    ]
    assert saved == [
        {"other": 1, "dismissed_alerts": ["a", "b"]},
        {"other": 1, "dismissed_alerts": []},
    ]


def test_update_is_tidied_and_limited():
    assert StackUpdate(items=["  k3s ", "K3S", "", "Vue  3"]).items == ["K3S", "Vue 3"]
    with pytest.raises(ValueError, match="At most"):
        StackUpdate(items=[f"t{i}" for i in range(21)])
