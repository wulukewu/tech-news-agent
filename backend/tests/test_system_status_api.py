from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

from app.api import scheduler

USER = {"discord_id": "1"}


@pytest.mark.asyncio
async def test_health_reports_only_the_database_probe():
    with patch.object(scheduler, "SupabaseService"):
        response = await scheduler.get_system_health(USER)

    assert set(response["data"]) == {"database"}
    assert response["data"]["database"]["connected"] is True


@pytest.mark.asyncio
async def test_statistics_reports_the_exact_article_count():
    service = MagicMock()
    query = service.return_value.client.table.return_value.select.return_value
    query.gte.return_value.limit.return_value.execute.return_value.count = 1234

    with patch.object(scheduler, "SupabaseService", service):
        response = await scheduler.get_fetch_statistics(USER)

    assert response["data"] == {"total_articles_24h": 1234}


@pytest.mark.asyncio
async def test_statistics_does_not_report_zero_when_the_query_fails():
    service = MagicMock()
    service.return_value.client.table.side_effect = RuntimeError("down")

    with patch.object(scheduler, "SupabaseService", service), pytest.raises(HTTPException):
        await scheduler.get_fetch_statistics(USER)
