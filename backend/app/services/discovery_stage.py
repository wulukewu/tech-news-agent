"""Resolve progress once by stage for both learning reports and recommendations."""

from typing import Any, NamedTuple


class StageFocus(NamedTuple):
    name: str
    skills: list[str]
    done: set[str]


def path_progress(
    client: Any, user_id: str, goal_id: str
) -> tuple[dict[str, Any], dict[int, list[dict[str, Any]]]]:
    paths = (
        client.table("learning_paths")
        .select("path_data, learning_stages(id, stage_order)")
        .eq("goal_id", goal_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    ).data
    if not paths:
        return {}, {}
    path = paths[0]
    data = path.get("path_data") or {}
    by_stage: dict[int, list[dict[str, Any]]] = {
        stage["order"]: [] for stage in data.get("stages") or []
    }
    orders = {s["id"]: s["stage_order"] for s in path.get("learning_stages") or []}
    progress = (
        client.table("learning_progress")
        .select("stage_id, stage_order, article_id, status, time_spent_minutes")
        .eq("user_id", user_id)
        .eq("goal_id", goal_id)
        .execute()
    ).data
    for row in progress:
        order = orders.get(row.get("stage_id"), row.get("stage_order"))
        # Legacy unassigned activity belongs to the goal, not to every stage.
        if order is None and len(by_stage) == 1:
            order = next(iter(by_stage))
        by_stage.setdefault(order if order is not None else -1, []).append(row)
    return data, by_stage


def current_stage(client: Any, user_id: str, goal_id: str) -> StageFocus:
    path, progress = path_progress(client, user_id, goal_id)
    finished = {"completed", "skipped"}
    done = {
        p["article_id"]
        for rows in progress.values()
        for p in rows
        if p.get("article_id") and p["status"] in finished
    }
    for stage in sorted(path.get("stages") or [], key=lambda s: s["order"]):
        states = {p["status"] for p in progress[stage["order"]]}
        if not states or not states <= finished:
            return StageFocus(stage["name"], stage.get("skills") or [], done)
    return StageFocus("", [], done)
