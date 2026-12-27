"""Old conversations stay usable and messages are counted once."""

from datetime import datetime, timedelta
from unittest.mock import MagicMock, patch

import pytest

from app.api._qa_helpers import _get_conversation_from_db, _save_messages_to_db


@pytest.mark.asyncio
async def test_old_conversation_is_returned_not_deleted() -> None:
    row = {"id": "c1", "expires_at": (datetime.utcnow() - timedelta(days=200)).isoformat()}
    supabase = MagicMock()
    table = supabase.client.table.return_value
    table.select.return_value.eq.return_value.eq.return_value.execute.return_value.data = [row]

    with patch("app.api._qa_helpers._get_supabase", return_value=supabase):
        assert await _get_conversation_from_db("c1", "u1") == row

    table.delete.assert_not_called()


@pytest.mark.asyncio
async def test_saving_messages_leaves_count_to_the_database_trigger() -> None:
    supabase = MagicMock()
    table = supabase.client.table.return_value
    table.select.return_value.eq.return_value.execute.return_value.data = [{"title": "t"}]

    with patch("app.api._qa_helpers._get_supabase", return_value=supabase):
        await _save_messages_to_db("c1", "question", None)

    assert "message_count" not in table.update.call_args.args[0]
