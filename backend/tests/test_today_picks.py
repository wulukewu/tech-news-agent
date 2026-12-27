"""Today's picks: which articles are chosen, and the reasons given for them."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest

from app.services import today_picks
from app.services.today_picks import choose, get_today_picks

NOW = datetime(2026, 12, 25, 12, tzinfo=UTC)


def row(title="T", category="AI", hours=1, feed=None, guide=None, depth=3):
    return {
        "id": str(uuid4()),
        "title": title,
        "url": f"https://example.com/{uuid4()}",
        "published_at": (NOW - timedelta(hours=hours)).isoformat(),
        "tinkering_index": depth,
        "ai_summary": "S",
        "actionable_takeaway": None,
        "reading_guide": guide,
        "feed_id": feed or str(uuid4()),
        "feeds": {"name": "F", "category": category},
    }


def test_variety_comes_before_score():
    rows = [row(category="AI") for _ in range(4)] + [
        row(category="Cloud", feed="same", hours=2),
        row(category="Cloud", feed="same", hours=3),
        row(category="Security", hours=20),
    ]
    picked = [r["feeds"]["category"] for r, _ in choose(rows, [], [], Counter(), NOW)]
    assert Counter(picked) == {"AI": 2, "Cloud": 1, "Security": 1}


def test_learning_goals_come_first_and_match_whole_words():
    rows = [
        row("Trust in models", guide={"verdict": "V"}),
        row("Memory safety", category="Lang", hours=20, guide={"verdict": "Rust 的新功能"}),
    ]
    picks = choose(rows, [], ["Rust"], Counter(), NOW)
    assert [r["title"] for r, _ in picks] == ["Memory safety", "Trust in models"]
    assert (picks[0][1].kind, picks[0][1].value) == ("goal", "Rust")
    assert picks[1][1] is None


@pytest.mark.parametrize(("count", "claimed"), [(2, False), (3, True)])
def test_saved_articles_are_a_reason_only_when_there_are_a_few(count, claimed):
    [(_, reason)] = choose([row()], [], [], Counter({"AI": count}), NOW)
    assert bool(reason) is claimed
    assert not claimed or reason.count == count


def client_with(**tables):
    client = MagicMock()

    def table(name):
        query = MagicMock()
        for step in ("select", "eq", "in_", "is_", "gte", "lte", "order", "limit"):
            getattr(query, step).return_value = query
        query.not_ = query
        query.execute.return_value.data = tables.get(name, [])
        return query

    client.table.side_effect = table
    return client


def test_window_grows_until_there_is_enough_and_read_articles_are_left_out():
    read = row("Read already")
    old = [row(f"Old {i}", f"C{i}", 80 + i) for i in range(12)]
    rows = [read, row("A", hours=2), row("B", "Cloud", 60), *old, row("Z", "X", 160)]
    client = client_with(
        user_subscriptions=[{"feed_id": "f"}],
        articles=rows,
        reading_list=[
            {"article_id": read["id"], "status": "Read", "articles": {"feeds": {"category": "AI"}}},
            {"article_id": rows[1]["id"], "status": "Unread", "articles": None},
        ],
    )
    with patch.object(today_picks, "_now", return_value=NOW):
        today = get_today_picks(client, "u1")
    assert (today.days, today.total) == (4, 15)
    titles = [a.title for a in today.articles]
    assert titles[:2] == ["A", "B"]
    assert "Read already" not in titles
    assert [a.is_in_reading_list for a in today.articles][:2] == [True, False]


def test_articles_shown_before_only_fill_empty_places():
    rows = [row(f"N{i}", f"C{i}", hours=30 + i) for i in range(4)] + [row("Seen", "S", hours=1)]
    client = client_with(user_subscriptions=[{"feed_id": "f"}], articles=rows)
    with patch.object(today_picks, "_now", return_value=NOW):
        fresh = get_today_picks(client, "u1", seen={rows[-1]["id"]})
        nothing_new = get_today_picks(client, "u1", seen={r["id"] for r in rows})
    assert "Seen" not in [a.title for a in fresh.articles]
    assert len(nothing_new.articles) == 5


@pytest.mark.parametrize(
    ("title", "kind"),
    [
        ("Announcing Rust 1.101.0", "release"),
        ("Critical vulnerability in nginx", "security"),
        ("Revenue grew 3.5 million", None),
        ("How I build and release plugins", None),
    ],
)
def test_news_that_matters_says_so(title, kind):
    [(_, reason)] = choose([row(title)], [], [], Counter(), NOW)
    assert (reason and reason.kind) == kind


def test_nothing_subscribed():
    assert get_today_picks(client_with(), "u1").articles == []


def test_today_is_not_taken_for_an_article_id():
    from fastapi.testclient import TestClient

    from app.api.auth import get_current_user
    from app.main import app

    app.dependency_overrides[get_current_user] = lambda: {"user_id": "u1"}
    try:
        with patch("app.api.articles.SupabaseService") as service, patch.object(
            today_picks, "_now", return_value=NOW
        ):
            service.return_value.client = client_with(
                user_subscriptions=[{"feed_id": "f"}], articles=[row("A")]
            )
            response = TestClient(app).get("/api/articles/today")
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code == 200
    [article] = response.json()["data"]["articles"]
    assert article["title"] == "A"
    assert article["feedName"] == "F"
    assert article["reason"] is None


def test_digest_leaves_out_what_was_already_sent():
    rows = [row("A"), row("B", "Cloud")]
    client = client_with(
        user_subscriptions=[{"feed_id": "f"}],
        articles=rows,
        dm_sent_articles=[{"article_id": rows[0]["id"]}],
    )
    with patch.object(today_picks, "_now", return_value=NOW):
        digest = get_today_picks(client, "u1", windows=(7,), for_digest=True)
        page = get_today_picks(client, "u1")
    assert [a.title for a in digest.articles] == ["B"]
    assert {a.title for a in page.articles} == {"A", "B"}


def test_what_the_user_runs_is_the_first_reason():
    rows = [row("Kubernetes 1.38 is out")]
    [(_, reason)] = choose(rows, ["Kubernetes"], ["Kubernetes"], Counter(), NOW)
    assert (reason.kind, reason.value) == ("stack", "Kubernetes")
