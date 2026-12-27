"""Recommendations used to fail on every request and report zero ratings."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.repositories.article import ArticleRepository
from app.repositories.reading_list import ReadingListRepository
from app.services.article_recommendation_service import ArticleRecommendationService, _aware


@pytest.mark.asyncio
async def test_ratings_are_counted_across_pages():
    pages = [[SimpleNamespace(rating=5)] * 100, [SimpleNamespace(rating=4)] * 3]
    reading_list = MagicMock()

    async def page_of(user_id, page, page_size):
        assert page_size <= 100, "the repository refuses larger pages"
        return pages[page - 1], None

    reading_list.list_by_user_with_pagination = page_of
    service = ArticleRecommendationService(AsyncMock(), reading_list)
    assert await service._get_user_rating_count(uuid4()) == 103


@pytest.mark.parametrize("repository", [ArticleRepository, ReadingListRepository])
def test_tables_without_deleted_at_are_not_filtered_by_it(repository):
    assert repository(MagicMock()).enable_soft_delete is False


def test_dates_with_and_without_time_zone_can_be_compared():
    assert _aware("2026-12-25T08:00:00") == _aware("2026-12-25T08:00:00Z")
