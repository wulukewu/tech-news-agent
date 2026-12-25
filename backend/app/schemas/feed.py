"""
Feed and Subscription Pydantic Schemas

This module defines the Pydantic models for feed and subscription-related
API requests and responses.
"""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, HttpUrl


class FeedResponse(BaseModel):
    """
    Feed response model with subscription status
    """

    id: UUID = Field(..., description="Feed UUID")
    name: str = Field(..., description="Feed name")
    url: HttpUrl = Field(..., description="RSS/Atom feed URL")
    category: str = Field(..., description="Feed category")
    is_subscribed: bool = Field(..., description="Whether the user is subscribed to this feed")
    is_custom: bool = Field(default=False, description="Whether this is a user-created custom feed")
    health_status: str = Field(
        default="unknown", description="Feed health: healthy, error, unknown"
    )
    last_updated: str | None = Field(
        default=None, description="ISO timestamp of last successful fetch"
    )
    latest_article_at: str | None = Field(
        default=None, description="ISO timestamp of the newest article from this feed"
    )
    notification_enabled: bool = Field(
        default=True, description="Whether DM notifications are enabled for this feed"
    )
    total_articles: int = Field(default=0, description="Total number of articles from this feed")
    articles_this_week: int = Field(default=0, description="Number of articles published this week")
    average_tinkering_index: float = Field(
        default=0.0, description="Average tinkering index of articles from this feed"
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "id": "123e4567-e89b-12d3-a456-426614174000",
                "name": "TechCrunch",
                "url": "https://techcrunch.com/feed/",
                "category": "Tech News",
                "is_subscribed": True,
            }
        }
    )


class SubscriptionToggleRequest(BaseModel):
    """
    Request model for toggling subscription status

    Used by POST /api/subscriptions/toggle endpoint.
    """

    feed_id: UUID = Field(..., description="Feed UUID to toggle subscription for")

    model_config = ConfigDict(
        json_schema_extra={"example": {"feed_id": "123e4567-e89b-12d3-a456-426614174000"}}
    )


class SubscriptionToggleResponse(BaseModel):
    """
    Response model for subscription toggle operation

    Returns the feed ID and the new subscription status.
    """

    feed_id: UUID = Field(..., description="Feed UUID")
    is_subscribed: bool = Field(..., description="New subscription status")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {"feed_id": "123e4567-e89b-12d3-a456-426614174000", "is_subscribed": True}
        }
    )


class BatchSubscribeRequest(BaseModel):
    """
    Request model for batch subscription operation

    Used by POST /api/subscriptions/batch endpoint.
    """

    feed_ids: list[UUID] = Field(..., description="List of feed UUIDs to subscribe to")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "feed_ids": [
                    "123e4567-e89b-12d3-a456-426614174000",
                    "223e4567-e89b-12d3-a456-426614174001",
                    "323e4567-e89b-12d3-a456-426614174002",
                ]
            }
        }
    )


class BatchSubscribeResponse(BaseModel):
    """
    Response model for batch subscription operation

    Returns counts of successful and failed subscriptions, along with error details.
    """

    subscribed_count: int = Field(..., description="Number of successful subscriptions")
    failed_count: int = Field(..., description="Number of failed subscriptions")
    errors: list[str] = Field(
        default_factory=list, description="List of error messages for failed subscriptions"
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "subscribed_count": 2,
                "failed_count": 1,
                "errors": ["Feed 323e4567-e89b-12d3-a456-426614174002 not found or inactive"],
            }
        }
    )
