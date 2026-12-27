"""
Preference Model

Manages per-user category weights and learning settings in the database.
Requirements: 4.3, 4.4, 4.5, 12.1, 12.2
"""

import json
from datetime import UTC, datetime
from typing import Any

from app.services.discovery import LearningPaused
from app.services.supabase_service import SupabaseService

DEFAULT_WEIGHT = 0.5
MIN_WEIGHT = 0.05
MAX_WEIGHT = 1.0


def category_weights(raw: Any) -> dict[str, float]:
    """Older rows contain a JSON string instead of an object in the JSONB column."""
    if isinstance(raw, str):
        raw = json.loads(raw)
    return dict(raw) if isinstance(raw, dict) else {}


class PreferenceModel:
    """Reads and updates user preference weights."""

    def __init__(self, supabase: SupabaseService | None = None):
        self.supabase = supabase or SupabaseService()

    async def get(self, user_id: str) -> dict[str, Any]:
        """Read without resetting a paused account on a transient database error."""
        client: Any = self.supabase.client
        rows = client.table("preference_model").select("*").eq("user_id", user_id).execute().data
        if not rows:
            return {
                "user_id": user_id,
                "category_weights": {},
                "learning_enabled": True,
                "max_weekly_conversations": 3,
                "conversations_this_week": 0,
            }
        row: dict[str, Any] = rows[0]
        row["category_weights"] = category_weights(row.get("category_weights"))
        return row

    async def apply_adjustments(
        self, user_id: str, adjustments: dict[str, float]
    ) -> dict[str, float]:
        """
        Apply weight_adjustments from FeedbackProcessor to stored weights.

        Uses gradual adjustment: new_weight = old + delta * 0.3 (dampening).
        Returns updated weights dict.
        """
        model = await self.get(user_id)
        if not model.get("learning_enabled", True):
            raise LearningPaused
        weights: dict[str, float] = model.get("category_weights") or {}

        for topic, delta in adjustments.items():
            current = weights.get(topic, DEFAULT_WEIGHT)
            # Gradual adjustment with dampening
            new_weight = current + delta * 0.3
            weights[topic] = round(max(MIN_WEIGHT, min(MAX_WEIGHT, new_weight)), 3)

        self._save(user_id, {"category_weights": weights})
        return weights

    async def set_weights(self, user_id: str, weights: dict[str, float]) -> None:
        """Directly set category weights (for manual override)."""
        # Clamp all values
        clamped = {k: round(max(MIN_WEIGHT, min(MAX_WEIGHT, v)), 3) for k, v in weights.items()}
        self._save(user_id, {"category_weights": clamped})

    async def update_settings(self, user_id: str, settings: dict[str, Any]) -> None:
        """Update learning settings (enabled, max_weekly_conversations)."""
        allowed = {"learning_enabled", "max_weekly_conversations"}
        update = {k: v for k, v in settings.items() if k in allowed}
        if not update:
            return
        self._save(user_id, update)

    # ── private ──────────────────────────────────────────────────────────────

    def _save(self, user_id: str, changes: dict[str, Any]) -> None:
        # First-time users can pause before a preference row exists. Only send
        # changed columns; propagate write failures instead of confirming a no-op.
        self.supabase.client.table("preference_model").upsert(
            {"user_id": user_id, **changes, "updated_at": datetime.now(UTC).isoformat()},
            on_conflict="user_id",
        ).execute()
