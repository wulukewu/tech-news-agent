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
    latest, alerts = stack.product_status(KUBERNETES, version)
    assert latest == "1.38.0"
    assert [(a.kind, a.label, a.major) for a in alerts] == expected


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
        {"vendorProject": "Rancher", "product": "k3s", "cveID": "CVE-1", "dateAdded": "2026-12-20"},
        {"vendorProject": "Rancher", "product": "k3s", "cveID": "CVE-0", "dateAdded": "2020-01-01"},
    ]
    return httpx.Response(200, json={"vulnerabilities": rows})


async def check(items, get):
    article = {"id": "a1", "title": "Kubernetes news", "url": "https://x", "reading_guide": None}
    with (
        patch.object(stack, "_get", get),
        patch.object(stack, "get_items", return_value=items),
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


def test_urgent_leaves_out_patches_and_old_news():
    def alert(kind, day, major=False):
        return StackAlert(kind=kind, label="x", date=day, major=major)

    item = StackItem(
        name="k3s",
        alerts=[
            alert("eol", date(2026, 8, 1)),
            alert("eol_soon", date(2027, 1, 1)),
            alert("release", TODAY),
            alert("release", TODAY, major=True),
        ],
    )
    assert [a.kind for _, a in stack.urgent([item])] == ["eol", "eol_soon", "release"]
    assert [a.kind for _, a in stack.urgent([item], since=TODAY)] == ["release"]


def test_update_is_tidied_and_limited():
    assert StackUpdate(items=["  k3s ", "K3S", "", "Vue  3"]).items == ["K3S", "Vue 3"]
    with pytest.raises(ValueError, match="At most"):
        StackUpdate(items=[f"t{i}" for i in range(21)])
