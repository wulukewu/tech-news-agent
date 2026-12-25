"""
REST API endpoints for the Knowledge Graph Agent.
Requirements: 7.1-7.2, 6.1-6.6
"""

import logging
from typing import Any, Dict, List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from ..api.auth import get_current_user
from ..qa_agent.knowledge_graph import (
    KnowledgeGraphBuilder,
    NodeStatus,
    ProgressTracker,
    RecommendationEngine,
)
from ..qa_agent.knowledge_graph.article_matching import (
    MIN_SIMILARITY,
    is_relevant,
    mentions,
    subject_tags,
)
from ..qa_agent.knowledge_graph.graph_database import GraphDatabase

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/knowledge-graph", tags=["knowledge-graph"])


# ── Request / Response models ─────────────────────────────────────────────────


class CreateDomainRequest(BaseModel):
    name: str
    display_name: str
    description: str = ""
    icon: str = "📚"


class UpdateNodeStatusRequest(BaseModel):
    status: str  # not_started | in_progress | completed


# ── Helpers ───────────────────────────────────────────────────────────────────


async def _get_builder() -> KnowledgeGraphBuilder:
    return KnowledgeGraphBuilder()


async def _get_db() -> GraphDatabase:
    return GraphDatabase()


# ── Endpoints ─────────────────────────────────────────────────────────────────


@router.get("/domains")
async def list_domains(
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: GraphDatabase = Depends(_get_db),
) -> List[Dict]:
    """List built-in domains + user's own custom domains."""
    user_id = current_user["user_id"]
    domains = await db.get_all_domains(user_id)

    result = []
    for domain in domains:
        progress_map = await db.get_user_progress(user_id, domain.id)
        nodes = await db.get_nodes_by_domain(domain.id)
        total = len(nodes)
        completed = sum(1 for n in nodes if progress_map.get(str(n.id)) == NodeStatus.COMPLETED)
        domain.node_count = total
        domain.user_progress_pct = (completed / total * 100) if total > 0 else 0.0
        result.append(domain.to_dict())

    return result


@router.post("/domains")
async def create_domain(
    body: CreateDomainRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    builder: KnowledgeGraphBuilder = Depends(_get_builder),
) -> Dict:
    """Create a new custom domain and build its graph via LLM."""
    user_id = current_user["user_id"]
    domain = await builder.get_or_build_domain(body.name, user_id)
    return domain.to_dict()


@router.get("/domains/{domain_name}")
async def get_domain_graph(
    domain_name: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    builder: KnowledgeGraphBuilder = Depends(_get_builder),
) -> Dict:
    """Get full graph data for a domain (builds it if it doesn't exist)."""
    user_id = current_user["user_id"]
    graph = await builder.get_graph_data(domain_name, user_id)
    return graph.to_dict()


@router.get("/domains/{domain_name}/progress")
async def get_domain_progress(
    domain_name: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: GraphDatabase = Depends(_get_db),
) -> Dict:
    """Get user's learning progress for a domain."""
    user_id = current_user["user_id"]
    domain = await db.get_domain_by_name(domain_name, user_id)
    if not domain:
        raise HTTPException(status_code=404, detail=f"Domain '{domain_name}' not found")

    tracker = ProgressTracker(db)
    progress = await tracker.get_domain_progress(user_id, domain.id, domain.display_name)
    return progress.to_dict()


@router.post("/nodes/{node_id}/complete")
async def complete_node(
    node_id: str,
    body: UpdateNodeStatusRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: GraphDatabase = Depends(_get_db),
) -> Dict:
    """Update a node's learning status."""
    try:
        status = NodeStatus(body.status)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status '{body.status}'. Must be: not_started, in_progress, completed",
        )

    user_id = current_user["user_id"]
    tracker = ProgressTracker(db)
    await tracker.mark_node(user_id, UUID(node_id), status)
    return {"success": True, "node_id": node_id, "status": status.value}


@router.get("/domains/{domain_name}/recommendations")
async def get_recommendations(
    domain_name: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    max_results: int = Query(default=5, ge=1, le=10),
    db: GraphDatabase = Depends(_get_db),
) -> List[Dict]:
    """Get personalized learning recommendations for a domain."""
    user_id = current_user["user_id"]
    domain = await db.get_domain_by_name(domain_name, user_id)
    if not domain:
        raise HTTPException(status_code=404, detail=f"Domain '{domain_name}' not found")

    engine = RecommendationEngine(db)
    recs = await engine.get_recommendations(user_id, domain.id, max_results)
    return [r.to_dict() for r in recs]


@router.get("/export/{domain_name}")
async def export_domain(
    domain_name: str,
    format: str = Query(default="json", regex="^(json|graphml)$"),
    current_user: Dict[str, Any] = Depends(get_current_user),
    builder: KnowledgeGraphBuilder = Depends(_get_builder),
) -> Any:
    """Export domain graph as JSON or GraphML."""
    user_id = current_user["user_id"]
    graph = await builder.get_graph_data(domain_name, user_id)

    if format == "graphml":
        return _to_graphml(graph)

    return graph.to_dict()


@router.post("/domains/{domain_name}/rebuild")
async def rebuild_domain(
    domain_name: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    builder: KnowledgeGraphBuilder = Depends(_get_builder),
) -> Dict:
    """Force rebuild a domain's graph via LLM (incremental)."""
    user_id = current_user["user_id"]
    try:
        domain = await builder.rebuild_domain(domain_name, user_id)
        return domain.to_dict()
    except Exception as e:
        logger.error(f"rebuild_domain failed for '{domain_name}': {e}")
        raise HTTPException(status_code=500, detail=f"Graph generation failed: {str(e)}")


@router.delete("/domains/{domain_name}")
async def delete_domain(
    domain_name: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    db: GraphDatabase = Depends(_get_db),
) -> Dict:
    """Delete a custom domain (only domains created by the current user)."""
    user_id = current_user["user_id"]
    domain = await db.get_domain_by_name(domain_name, user_id)

    if not domain:
        raise HTTPException(status_code=404, detail=f"Domain '{domain_name}' not found")
    if domain.is_builtin:
        raise HTTPException(status_code=403, detail="Built-in domains cannot be deleted")

    # Verify ownership
    result = (
        db.db.client.table("technical_domains")
        .select("created_by")
        .eq("id", str(domain.id))
        .execute()
    )
    if not result.data or str(result.data[0].get("created_by")) != str(user_id):
        raise HTTPException(status_code=403, detail="You can only delete your own domains")

    db.db.client.table("technical_domains").delete().eq("id", str(domain.id)).execute()
    return {"success": True, "deleted": domain_name}


@router.get("/nodes/{node_id}/articles")
async def get_node_articles(
    node_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
    limit: int = Query(default=5, ge=1, le=20),
    db: GraphDatabase = Depends(_get_db),
) -> List[Dict]:
    """Get articles related to a knowledge node, best match first. May be empty."""
    client = db.db.client

    result = (
        client.table("knowledge_nodes")
        .select("*, technical_domains(name)")
        .eq("id", node_id)
        .execute()
    )
    if not result.data:
        raise HTTPException(status_code=404, detail="Node not found")
    node = result.data[0]
    domain = (node.get("technical_domains") or {}).get("name") or ""

    embedding = node.get("embedding") or await _embed_node(client, node)
    if embedding:
        response = client.rpc(
            "match_articles",
            {
                "query_embedding": embedding,
                "match_count": 20,
                "match_threshold": MIN_SIMILARITY,
            },
        ).execute()
        articles = [a for a in response.data or [] if is_relevant(a, domain, node.get("tags"))]
    else:
        articles = _find_by_title(client, node)
    articles = articles[:limit]
    if not articles:
        return []

    saved = (
        client.table("reading_list")
        .select("article_id, status")
        .eq("user_id", str(current_user["user_id"]))
        .in_("article_id", [a["id"] for a in articles])
        .execute()
    )
    status = {row["article_id"]: row["status"] for row in saved.data or []}
    return [
        {
            "id": a["id"],
            "title": a["title"],
            "url": a["url"],
            "published_at": a.get("published_at"),
            "reading_status": status.get(a["id"]),
        }
        for a in articles
    ]


async def _embed_node(client, node: Dict[str, Any]) -> List[float] | None:
    """Embed a topic that has no vector yet, and keep it for next time."""
    from app.services.voyage_embedding import embed_text

    embedding = await embed_text(f"{node['display_name']} {node.get('description') or ''}")
    if embedding:
        client.table("knowledge_nodes").update({"embedding": embedding}).eq(
            "id", node["id"]
        ).execute()
    return embedding


def _find_by_title(client, node: Dict[str, Any]) -> List[Dict]:
    """Used when embeddings are unavailable: the title must name the topic."""
    found: Dict[str, Dict] = {}
    for term in [node["display_name"], *subject_tags(node.get("tags"))][:4]:
        response = (
            client.table("articles")
            .select("id, title, url, published_at")
            .ilike("title", f"%{term}%")
            .order("published_at", desc=True)
            .limit(20)
            .execute()
        )
        for row in response.data or []:
            if mentions(term, row["title"]):
                found.setdefault(row["id"], row)
    return list(found.values())


# ── GraphML export helper ─────────────────────────────────────────────────────


def _to_graphml(graph) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<graphml xmlns="http://graphml.graphdrawing.org/graphml">',
        f'  <graph id="{graph.domain.name}" edgedefault="directed">',
    ]
    for node in graph.nodes:
        lines.append(
            f'    <node id="{node.id}"><data key="label">{node.display_name}</data>'
            f'<data key="status">{node.status.value}</data></node>'
        )
    for i, edge in enumerate(graph.edges):
        lines.append(
            f'    <edge id="e{i}" source="{edge.source_node_id}" '
            f'target="{edge.target_node_id}" type="{edge.dependency_type.value}"/>'
        )
    lines += ["  </graph>", "</graphml>"]
    return "\n".join(lines)
