"""Decides whether saving or rating an article may generate reminders."""

import logging
from datetime import datetime, timedelta, timezone

from app.services.supabase_service import SupabaseService

logger = logging.getLogger(__name__)

REMINDER_DEFAULTS = {
    "reminder_enabled": True,
    "reminder_on_add": True,
    "reminder_on_rate": True,
    "reminder_cooldown_hours": 4,
}

_TRIGGER_SETTINGS = {"added": "reminder_on_add", "rated": "reminder_on_rate"}


async def load_reminder_settings(supabase: SupabaseService, user_id: str) -> dict:
    """Read the user's reminder settings, falling back to the defaults."""
    try:
        r = (
            supabase.client.table("user_notification_preferences")
            .select(",".join(REMINDER_DEFAULTS))
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        if r.data:
            row = r.data[0]
            return {
                key: default if row.get(key) is None else row[key]
                for key, default in REMINDER_DEFAULTS.items()
            }
    except Exception as exc:
        logger.warning("Failed to load reminder settings for user %s: %s", user_id, exc)
    return dict(REMINDER_DEFAULTS)


async def reminder_allowed(supabase: SupabaseService, user_id: str, trigger: str) -> bool:
    """Apply the on/off switches and the cooldown to a trigger ("added" or "rated")."""
    settings = await load_reminder_settings(supabase, user_id)
    if not settings["reminder_enabled"] or not settings[_TRIGGER_SETTINGS[trigger]]:
        return False

    cooldown_hours = settings["reminder_cooldown_hours"]
    if cooldown_hours <= 0:
        return True
    since = datetime.now(timezone.utc) - timedelta(hours=cooldown_hours)
    recent = (
        supabase.client.table("reminder_log")
        .select("id")
        .eq("user_id", user_id)
        .gte("sent_at", since.isoformat())
        .limit(1)
        .execute()
    )
    return not recent.data
