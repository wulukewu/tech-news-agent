"""Related articles must be about the topic, or the list stays empty."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.knowledge_graph import get_node_articles
from app.qa_agent.knowledge_graph.article_matching import is_relevant, mentions


@pytest.mark.parametrize(
    ("title", "similarity", "domain", "tags", "expected"),
    [
        ("How Docker Works Under the Hood", 0.51, "devops", ["containerization"], True),
        ("Announcing TypeScript 7.1", 0.35, "typescript", ["modules"], True),
        ("Terraform Stacks, explained", 0.40, "devops", ["terraform"], True),
        # Close in vector space, but not about the topic
        ("Quoting Andy Masley", 0.40, "machine-learning", ["machine learning"], False),
        ("Aliases at project scope in Boundary", 0.35, "graphql", ["aliases"], False),
        ("Anti-Patterns to Avoid", 0.39, "typescript", ["patterns"], False),
        ("Announcing TypeScript 7.1", 0.20, "typescript", [], False),
    ],
)
def test_is_relevant(title, similarity, domain, tags, expected):
    assert is_relevant({"title": title, "similarity": similarity}, domain, tags) is expected


def test_mentions_matches_whole_words():
    assert mentions("Go", "How Go makes TypeScript faster")
    assert not mentions("Go", "Google Shopping and Mongo")


def _db(node, matches=(), titles=(), saved=()):
    tables = {}

    def table(name):
        if name not in tables:
            t = MagicMock()
            for method in ("select", "eq", "in_", "ilike", "order", "limit", "update"):
                getattr(t, method).return_value = t
            rows = {"knowledge_nodes": [node], "articles": titles, "reading_list": saved}[name]
            t.execute.return_value = MagicMock(data=list(rows))
            tables[name] = t
        return tables[name]

    db = MagicMock()
    db.db.client.table.side_effect = table
    db.db.client.rpc.return_value.execute.return_value = MagicMock(data=list(matches))
    return db, table


NODE = {
    "id": "n1",
    "display_name": "Containerization",
    "description": "Containers",
    "tags": ["docker"],
    "embedding": None,
    "technical_domains": {"name": "devops"},
}


@pytest.mark.asyncio
async def test_missing_embedding_is_created_stored_and_used():
    match = {"id": "a1", "title": "Docker internals", "url": "u", "similarity": 0.5}
    saved = [{"article_id": "a1", "status": "Read"}]
    db, table = _db(NODE, matches=[match], saved=saved)

    with patch("app.services.voyage_embedding.embed_text", AsyncMock(return_value=[0.1])):
        articles = await get_node_articles("n1", {"user_id": "u1"}, 5, db)

    table("knowledge_nodes").update.assert_called_once_with({"embedding": [0.1]})
    assert [(a["id"], a["reading_status"]) for a in articles] == [("a1", "Read")]


@pytest.mark.asyncio
async def test_title_search_drops_partial_word_matches():
    titles = [
        {"id": "a1", "title": "A Docker primer", "url": "u"},
        {"id": "a2", "title": "Dockerless builds", "url": "u"},
    ]
    db, _ = _db(NODE, titles=titles)

    with patch("app.services.voyage_embedding.embed_text", AsyncMock(return_value=None)):
        articles = await get_node_articles("n1", {"user_id": "u1"}, 5, db)

    assert [a["id"] for a in articles] == ["a1"]
