"""Slow learning endpoints must not freeze the event loop for everyone else."""

import inspect
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from app.api.learning_path import progress
from app.qa_agent.knowledge_graph.graph_database import GraphDatabase
from app.qa_agent.learning_path.article_recommender import ArticleRecommender, _any_match


@pytest.mark.parametrize(
    "endpoint",
    [
        progress.get_supabase_service,
        progress.require_own_goal,
        progress.get_learning_progress,
        progress.get_article_recommendations,
    ],
)
def test_blocking_endpoints_run_in_a_worker_thread(endpoint):
    # FastAPI moves plain functions to a thread and runs coroutines on the event loop.
    assert not inspect.iscoroutinefunction(endpoint)


def test_any_match_quotes_terms():
    assert _any_match(("title", "category"), ["a,b", 'c"d']) == (
        'title.ilike."%a,b%",title.ilike."%c\\"d%",'
        'category.ilike."%a,b%",category.ilike."%c\\"d%"'
    )


def _query(rows):
    query = MagicMock()
    for name in ("select", "or_", "order", "limit", "eq", "in_"):
        getattr(query, name).return_value = query
    query.execute.return_value = MagicMock(data=rows)
    return query


@pytest.mark.asyncio
async def test_candidate_search_uses_two_queries_per_skill():
    article = {
        "id": str(uuid4()),
        "feed_id": str(uuid4()),
        "title": "Docker networking",
        "url": "https://example.com/a",
        "category": "DevOps",
    }
    query = _query([article])
    service = MagicMock()
    service.client.table.return_value = query
    skill = SimpleNamespace(name="docker-basics", tags=["docker", "containers", "images"])

    found = await ArticleRecommender(service)._find_relevant_articles(
        SimpleNamespace(skills=[skill]), "docker"
    )

    assert [a.title for a in found] == ["Docker networking"]
    assert query.execute.call_count == 2


@pytest.mark.asyncio
async def test_count_nodes_counts_only_completed_nodes_of_each_domain():
    a, b = uuid4(), uuid4()
    tables = {
        "knowledge_nodes": _query(
            [
                {"id": "n1", "domain_id": str(a)},
                {"id": "n2", "domain_id": str(a)},
                {"id": "n3", "domain_id": str(b)},
            ]
        ),
        "user_node_progress": _query([{"node_id": "n1"}, {"node_id": "gone"}]),
    }
    service = MagicMock()
    service.client.table.side_effect = tables.__getitem__

    counts = await GraphDatabase.count_nodes(SimpleNamespace(db=service), uuid4(), [a, b])

    assert counts == {str(a): (2, 1), str(b): (1, 0)}
