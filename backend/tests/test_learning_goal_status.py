"""
Learning goal pause/resume and ownership:

- PATCH only accepts active or paused, and only updates the caller's goal
- a goal that is not the caller's answers 404
"""

from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.learning_path import goals, progress


def supabase_returning(data):
    query = MagicMock()
    for name in ("update", "select", "eq", "limit"):
        getattr(query, name).return_value = query
    query.execute.return_value = MagicMock(data=data)
    service = MagicMock()
    service.client.table.return_value = query
    return service, query


def test_only_active_or_paused_are_accepted():
    with pytest.raises(ValidationError):
        goals.UpdateGoalStatusRequest(status="completed")


@pytest.mark.asyncio
async def test_pause_updates_only_the_callers_goal():
    supabase, query = supabase_returning([{"id": "g1"}])
    user = {"user_id": uuid4()}

    result = await goals.update_learning_goal_status(
        "g1", goals.UpdateGoalStatusRequest(status="paused"), user, supabase
    )

    assert result == {"success": True, "status": "paused"}
    query.update.assert_called_once_with({"status": "paused"})
    query.eq.assert_any_call("user_id", str(user["user_id"]))


@pytest.mark.asyncio
async def test_pause_of_unknown_goal_is_404():
    supabase, _ = supabase_returning([])

    with pytest.raises(HTTPException) as error:
        await goals.update_learning_goal_status(
            "g1", goals.UpdateGoalStatusRequest(status="paused"), {"user_id": uuid4()}, supabase
        )

    assert error.value.status_code == 404


@pytest.mark.asyncio
async def test_progress_endpoints_reject_other_users_goals():
    supabase, _ = supabase_returning([])

    with pytest.raises(HTTPException) as error:
        await progress.require_own_goal("g1", {"user_id": uuid4()}, supabase)

    assert error.value.status_code == 404
