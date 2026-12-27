"""Manage the signed-in user's discovery memory and article feedback."""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.responses import SuccessResponse, success_response
from app.services.discovery import (
    Discovery,
    Instruction,
    LearningPaused,
    Memory,
    MemoryLimit,
    Reaction,
    forget,
    react,
    recall,
    remember,
)
from app.services.supabase_service import SupabaseService

from .auth import get_current_user

router = APIRouter()


class Update(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Instruction] = Field(min_length=1, max_length=32)
    origin: Literal["web", "import"] = "web"


class Vote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reaction: Reaction | None


@router.get("", response_model=SuccessResponse[Discovery])
def get_discovery(current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    return success_response(recall(client, str(current_user["user_id"]), datetime.now(UTC)))


@router.post("/memories", response_model=SuccessResponse[list[Memory]])
def add_memories(update: Update, current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    try:
        return success_response(
            remember(client, str(current_user["user_id"]), update.items, update.origin)
        )
    except MemoryLimit as exc:
        raise HTTPException(409, detail="Memory limit reached") from exc


@router.delete("/memories/{memory_id}", response_model=SuccessResponse[bool])
def remove_memory(memory_id: UUID, current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    forget(client, str(current_user["user_id"]), memory_id)
    return success_response(True)


@router.put("/feedback/{article_id}", response_model=SuccessResponse[bool])
def set_feedback(article_id: UUID, vote: Vote, current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    try:
        if not react(client, str(current_user["user_id"]), article_id, vote.reaction):
            raise HTTPException(404, detail="Article not found")
    except LearningPaused as exc:
        raise HTTPException(409, detail="Learning is paused") from exc
    return success_response(True)
