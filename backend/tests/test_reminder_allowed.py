"""The reminder settings page must actually control reminder generation."""

from unittest.mock import MagicMock

import pytest

from app.services.reminder_service import reminder_allowed


def _supabase(settings: dict | None, recent: list | None = None):
    tables = {}

    def table(name):
        if name not in tables:
            t = MagicMock()
            for method in ("select", "eq", "gte", "limit"):
                getattr(t, method).return_value = t
            rows = recent or [] if name == "reminder_log" else [settings] if settings else []
            t.execute.return_value = MagicMock(data=rows)
            tables[name] = t
        return tables[name]

    supabase = MagicMock()
    supabase.client.table.side_effect = table
    return supabase


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("settings", "trigger", "recent", "expected"),
    [
        (None, "added", [], True),
        ({"reminder_enabled": False}, "added", [], False),
        ({"reminder_on_add": False}, "added", [], False),
        ({"reminder_on_add": False}, "rated", [], True),
        ({"reminder_on_rate": False}, "rated", [], False),
        ({"reminder_cooldown_hours": 4}, "added", [{"id": "r"}], False),
        ({"reminder_cooldown_hours": 0}, "added", [{"id": "r"}], True),
    ],
)
async def test_reminder_allowed(settings, trigger, recent, expected):
    assert await reminder_allowed(_supabase(settings, recent), "u1", trigger) is expected
