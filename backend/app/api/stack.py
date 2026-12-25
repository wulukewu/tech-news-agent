"""The technologies a user runs, and what changed in them."""

import asyncio

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.api.auth import get_current_user
from app.schemas.responses import SuccessResponse, success_response
from app.services.stack_service import (
    StackItem,
    StackUpdate,
    catalog,
    dismiss,
    get_stack,
    save_items,
)
from app.services.supabase_service import SupabaseService

router = APIRouter()


@router.get("", response_model=SuccessResponse[list[StackItem]])
async def read_stack(current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    return success_response(await get_stack(client, str(current_user["user_id"])))


@router.put("", response_model=SuccessResponse[list[StackItem]])
async def replace_stack(update: StackUpdate, current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    user_id = str(current_user["user_id"])
    await asyncio.to_thread(save_items, client, user_id, update.items)
    return success_response(await get_stack(client, user_id))


class Dismissal(BaseModel):
    id: str = Field(max_length=200)
    dismissed: bool = True


@router.post("/dismiss", response_model=SuccessResponse[bool])
async def dismiss_alert(body: Dismissal, current_user: dict = Depends(get_current_user)):
    client = SupabaseService(validate_connection=False).client
    await asyncio.to_thread(dismiss, client, str(current_user["user_id"]), body.id, body.dismissed)
    return success_response(body.dismissed)


@router.get("/names", response_model=SuccessResponse[list[str]])
async def product_names(_: dict = Depends(get_current_user)):
    """Known product names, for suggestions while typing."""
    return success_response([product["label"] for product in await catalog()])
