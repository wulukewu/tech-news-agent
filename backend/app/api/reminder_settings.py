"""
Reminder Settings API - 讀寫用戶的智能提醒設定
"""

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.api.auth import get_current_user
from app.services.reminder_service import load_reminder_settings
from app.services.supabase_service import SupabaseService

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/reminders", tags=["reminders"])


class ReminderSettings(BaseModel):
    reminder_enabled: bool = True
    reminder_on_add: bool = True
    reminder_on_rate: bool = True
    reminder_cooldown_hours: int = Field(default=4, ge=0, le=72)


@router.get("/settings", response_model=ReminderSettings)
async def get_reminder_settings(current_user: dict[str, Any] = Depends(get_current_user)):
    supabase = SupabaseService()
    data = await load_reminder_settings(supabase, str(current_user["user_id"]))
    return ReminderSettings(**data)


@router.put("/settings", response_model=ReminderSettings)
async def update_reminder_settings(
    body: ReminderSettings,
    current_user: dict[str, Any] = Depends(get_current_user),
):
    supabase = SupabaseService()
    user_id = current_user["user_id"]

    try:
        supabase.client.table("user_notification_preferences").update(body.model_dump()).eq(
            "user_id", user_id
        ).execute()
    except Exception as e:
        # 欄位不存在（migration 未執行）
        if "column" in str(e).lower() or "schema" in str(e).lower():
            raise HTTPException(
                status_code=503,
                detail="Reminder settings columns not yet migrated. Run migrations/007_add_reminder_settings.sql in Supabase.",
            )
        raise HTTPException(status_code=500, detail=str(e))

    return body
