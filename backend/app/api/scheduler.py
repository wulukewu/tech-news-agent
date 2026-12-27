"""
Scheduler API endpoints for manual trigger and status monitoring.
"""

import asyncio
import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.auth import get_current_user
from app.schemas.responses import success_response
from app.services.supabase_service import SupabaseService
from app.tasks.scheduler import background_fetch_job, get_scheduler_health

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/scheduler/trigger")
async def trigger_scheduler_manually(current_user: dict[str, Any] = Depends(get_current_user)):
    """
    Manually trigger the background fetch job.

    This endpoint allows authenticated users to manually trigger the scheduler
    to fetch new articles immediately, without waiting for the scheduled time.

    The job runs asynchronously in the background and returns immediately.

    Returns:
        - 202: Job triggered successfully
        - 401: Unauthorized (no valid token)
    """
    try:
        logger.info(f"Manual scheduler trigger requested by user {current_user['discord_id']}")

        # Create a background task to run the job
        asyncio.create_task(background_fetch_job())

        return success_response(
            {
                "status": "triggered",
                "message": "Scheduler job has been triggered manually and is running in the background.",
            }
        )
    except Exception as e:
        logger.error(f"Failed to trigger scheduler manually: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to trigger scheduler"
        )


@router.get("/scheduler/status")
async def get_scheduler_status(current_user: dict[str, Any] = Depends(get_current_user)):
    """
    Get the current status of the scheduler.

    Returns detailed information about the last execution, including:
    - Last execution time
    - Articles processed
    - Failed operations
    - Health status
    - Is running status
    - Next execution time

    Returns:
        - 200: Status retrieved successfully
        - 401: Unauthorized (no valid token)
    """
    try:
        health_data = await get_scheduler_health()

        return success_response(health_data)
    except Exception as e:
        logger.error(f"Failed to get scheduler status: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to get scheduler status",
        )


@router.get("/system/health")
async def get_system_health(current_user: dict[str, Any] = Depends(get_current_user)):
    """
    Probe the database and report how long the probe took.

    Returns:
        - 200: Health metrics retrieved successfully
        - 401: Unauthorized (no valid token)
    """
    try:
        supabase = SupabaseService()

        started = time.perf_counter()
        try:
            supabase.client.table("users").select("id").limit(1).execute()
            connected = True
            response_time = int((time.perf_counter() - started) * 1000)
        except Exception as e:
            logger.error(f"Database health check failed: {e}")
            connected = False
            response_time = 0

        return success_response(
            {
                "database": {
                    "connected": connected,
                    "response_time": response_time,
                    "last_checked": datetime.now(UTC).isoformat(),
                },
            }
        )
    except Exception as e:
        logger.error(f"Failed to get system health: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to get system health",
        )


@router.get("/system/statistics")
async def get_fetch_statistics(current_user: dict[str, Any] = Depends(get_current_user)):
    """
    Count the articles stored in the last 24 hours.

    Returns:
        - 200: Statistics retrieved successfully
        - 401: Unauthorized (no valid token)
        - 500: The count could not be read
    """
    try:
        supabase = SupabaseService()
        since = (datetime.now(UTC) - timedelta(hours=24)).isoformat()
        result = (
            supabase.client.table("articles")
            .select("id", count="exact")
            .gte("created_at", since)
            .limit(1)
            .execute()
        )

        return success_response({"total_articles_24h": result.count or 0})
    except Exception as e:
        logger.error(f"Failed to get fetch statistics: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to get fetch statistics",
        )
