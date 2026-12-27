import asyncio
import logging
from datetime import UTC, datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.core.config import settings
from app.core.exceptions import SupabaseServiceError
from app.schemas.article import BatchResult
from app.services.article_reader import read_articles
from app.services.llm_service import LLMService
from app.services.rss_service import RSSService
from app.services.supabase_service import SupabaseService

logger = logging.getLogger(__name__)

# Global scheduler instance (initialized lazily)
_scheduler: AsyncIOScheduler | None = None

# Global dynamic scheduler instance (initialized lazily)
_dynamic_scheduler = None


def get_scheduler() -> AsyncIOScheduler | None:
    """Get the global scheduler instance."""
    return _scheduler


def get_dynamic_scheduler():
    """Get the global dynamic scheduler instance."""
    return _dynamic_scheduler


def __getattr__(name: str):
    """
    Dynamic attribute access for backward compatibility.
    Allows 'from app.tasks.scheduler import scheduler' to work correctly.
    """
    if name == "scheduler":
        return _scheduler
    raise AttributeError(f"module '{__name__}' has no attribute '{name}'")


# Global health tracking
_scheduler_health = {
    "last_execution_time": None,
    "last_articles_processed": 0,
    "last_failed_operations": 0,
    "last_total_operations": 0,
    # Articles analyzed but dropped because DB insertion exhausted retries;
    # recovery path is RSS re-feed (they look new next cycle) or Stage 2.5.
    "last_unpersisted_articles": 0,
    # --- pipeline observability (final-project minimal version, 2026-12-25) ---
    # Per-run batch accounting; zero-output alarm closes the silent-data-loss
    # window that produced the Aug-Dec 2026 outage.
    "last_run": {},
    "totals": {
        "runs": 0,
        "fetched_new": 0,
        "inserted": 0,
        "insert_updated": 0,
        "insert_failed": 0,
        "analysis_failed": 0,
        "reprocessed": 0,
    },
    "consecutive_zero_insert_runs": 0,
    "last_successful_insert_at": None,
}

# Track feed changes between executions (Requirement 16.5)
_last_feed_urls = set()


def record_run_outcome(
    *,
    fetched_new: int,
    inserted: int,
    insert_updated: int,
    insert_failed: int,
    analysis_failed: int,
    reprocessed: int,
    execution_time: datetime | None = None,
) -> dict:
    """Account one finished fetch run into ``_scheduler_health``.

    Adds per-run stats, accumulates totals, maintains the consecutive
    zero-insert streak, and emits the zero-output critical signal:
    new articles were ingested yet nothing was persisted (the Aug-Dec 2026
    outage signature). Pure bookkeeping — safe to call on empty runs.
    """
    from app.core.pipeline_guard import (
        next_consecutive_zero_run,
        should_alert_zero_output,
    )

    stats = {
        "fetched_new": fetched_new,
        "inserted": inserted,
        "insert_updated": insert_updated,
        "insert_failed": insert_failed,
        "analysis_failed": analysis_failed,
        "reprocessed": reprocessed,
    }
    _scheduler_health["last_run"] = stats
    _scheduler_health["last_execution_time"] = execution_time or datetime.now(UTC)
    _scheduler_health["last_articles_processed"] = fetched_new
    _scheduler_health["last_failed_operations"] = insert_failed + analysis_failed
    _scheduler_health["last_total_operations"] = fetched_new

    totals = _scheduler_health["totals"]
    totals["runs"] += 1
    for key in (
        "fetched_new",
        "inserted",
        "insert_updated",
        "insert_failed",
        "analysis_failed",
        "reprocessed",
    ):
        totals[key] += int(stats.get(key, 0) or 0)

    if inserted > 0:
        _scheduler_health["consecutive_zero_insert_runs"] = 0
        _scheduler_health["last_successful_insert_at"] = _scheduler_health[
            "last_execution_time"
        ].isoformat()
    else:
        _scheduler_health["consecutive_zero_insert_runs"] = next_consecutive_zero_run(
            _scheduler_health["consecutive_zero_insert_runs"], fetched_new, inserted
        )

    if should_alert_zero_output(fetched_new, inserted):
        logger.critical(
            "zero_output_batch: new articles ingested but none persisted "
            "(silent data loss signature)",
            extra={
                "fetched_new": fetched_new,
                "inserted": inserted,
                "analysis_failed": analysis_failed,
                "insert_failed": insert_failed,
                "consecutive_zero_insert_runs": _scheduler_health["consecutive_zero_insert_runs"],
            },
        )
    return stats


async def background_fetch_job():
    """
    Background job that orchestrates the pipeline:
    1. Load active feeds from database
    2. Fetch new articles from RSS feeds (with deduplication)
    3. Analyze articles with LLM
    4. Insert results into database
    5. Log statistics at each stage

    This job does NOT send Discord notifications - it only populates the article pool.

    Implements comprehensive error handling:
    - Wraps entire task in try-except to prevent scheduler crash
    - Logs all exceptions with full stack traces
    - Implements retry logic with exponential backoff for database operations
    - On unrecoverable insertion failure, logs the affected article count
      (tracked in _scheduler_health) and skips the current execution
    - Logs critical errors and skips current execution when all retries fail
    - Continues normal operation on next scheduled execution

    Validates: Requirements 1.1, 1.3, 2.1, 3.1, 4.1, 5.4, 5.5, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7
    """
    job_start_time = datetime.now(UTC)
    logger.info(f"Starting background_fetch_job at {job_start_time.isoformat()}")

    try:
        # Stage 1: Load active feeds from database with retry logic
        logger.info("Stage 1: Loading active feeds from database")

        feeds = None
        for attempt in range(3):  # Max 3 retries (Requirement 9.3)
            try:
                supabase = SupabaseService()
                feeds = await supabase.get_active_feeds()
                break  # Success, exit retry loop
            except SupabaseServiceError as e:
                retry_delay = 2**attempt  # Exponential backoff: 1s, 2s, 4s (Requirement 9.3)
                logger.error(
                    f"Database connection failed during feed loading (attempt {attempt + 1}/3): {e}",
                    exc_info=True,
                )

                if attempt < 2:  # Not the last attempt
                    logger.info(f"Retrying in {retry_delay} seconds...")
                    await asyncio.sleep(retry_delay)
                else:
                    # All retries failed (Requirement 9.4, 9.5)
                    logger.critical(
                        "All database retry attempts failed during feed loading. "
                        "Skipping current job execution. Will retry on next scheduled execution.",
                        exc_info=True,
                    )
                    return  # Skip current execution (Requirement 9.4)

        if not feeds:
            logger.warning("No active feeds found in database. Job completed with no work.")
            return

        # Track feed changes since last execution (Requirement 16.5)
        current_feed_urls = {str(feed.url) for feed in feeds}

        if _last_feed_urls:
            # Calculate added and removed feeds
            added_feeds = current_feed_urls - _last_feed_urls
            removed_feeds = _last_feed_urls - current_feed_urls

            if added_feeds or removed_feeds:
                logger.info(
                    f"Feed changes detected: {len(added_feeds)} added, {len(removed_feeds)} removed since last execution"
                )
            else:
                logger.info("No feed changes since last execution")
        else:
            logger.info("First execution - no previous feed list to compare")

        # Update last feed URLs for next execution
        _last_feed_urls.clear()
        _last_feed_urls.update(current_feed_urls)

        logger.info(f"Loaded {len(feeds)} active feeds")

        # Stage 2: Fetch new articles with deduplication
        logger.info("Stage 2: Fetching new articles from RSS feeds with deduplication")
        rss = RSSService(days_to_fetch=settings.rss_fetch_days)
        new_articles, successful_feed_ids = await rss.fetch_new_articles(feeds, supabase)

        logger.info(f"Found {len(new_articles)} new articles after deduplication")

        # Update last_fetched_at for all feeds that were successfully fetched
        if successful_feed_ids:
            await supabase.update_feeds_last_fetched(successful_feed_ids)

        # Stage 2.5: Query and re-process unanalyzed articles (Requirement 13.1, 13.2, 13.3, 13.4, 13.5, 13.6)
        logger.info("Stage 2.5: Querying unanalyzed articles for re-processing")
        unanalyzed_articles = await supabase.get_unanalyzed_articles(limit=100)

        total_reprocessed = 0  # Track re-processed articles
        llm = LLMService()  # Initialize LLM service for re-processing and new articles

        if unanalyzed_articles:
            logger.info(f"Found {len(unanalyzed_articles)} unanalyzed articles to re-process")

            # Convert unanalyzed articles to ArticleSchema for LLM processing
            from uuid import UUID

            from app.schemas.article import ArticleSchema

            articles_to_reprocess = []
            for article_data in unanalyzed_articles:
                try:
                    # Create ArticleSchema with minimal required fields
                    # We'll populate ai_summary and tinkering_index through LLM
                    article = ArticleSchema(
                        title=article_data.get("title", ""),
                        url=article_data["url"],
                        feed_id=UUID(article_data["feed_id"]),
                        feed_name="",  # Not needed for re-processing
                        category="",  # Not needed for re-processing
                        published_at=None,
                        tinkering_index=None,  # Will be populated by LLM
                        ai_summary=None,  # Will be populated by LLM
                    )
                    articles_to_reprocess.append(article)
                except Exception as e:
                    logger.warning(
                        f"Failed to parse unanalyzed article: {article_data}, error: {e}"
                    )
                    continue

            if articles_to_reprocess:
                logger.info(
                    f"Re-processing {len(articles_to_reprocess)} unanalyzed articles with LLM"
                )

                # Re-process with LLM
                await read_articles(llm, articles_to_reprocess)
                reprocessed_articles = await llm.evaluate_batch(articles_to_reprocess)

                # Convert to dict format and update in database
                articles_to_update = []
                for article in reprocessed_articles:
                    article_dict = {
                        "title": article.title,
                        "url": str(article.url),
                        "feed_id": str(article.feed_id),
                        "tinkering_index": article.tinkering_index,
                        "ai_summary": article.ai_summary,
                        "actionable_takeaway": article.ai_analysis.actionable_takeaway
                        if article.ai_analysis
                        else None,
                        "content": article.content,
                        "reading_guide": article.reading_guide,
                    }
                    articles_to_update.append(article_dict)

                # Update articles in database (UPSERT will update existing records)
                # This also updates the updated_at timestamp (Requirement 13.4)
                reprocess_result = await supabase.insert_articles(articles_to_update)

                logger.info(
                    f"Re-processing completed: "
                    f"{reprocess_result.updated_count} articles updated, "
                    f"{reprocess_result.failed_count} failed"
                )

                # Track re-processed count for final logging
                total_reprocessed = reprocess_result.updated_count
        else:
            logger.info("No unanalyzed articles found for re-processing")

        # If no new articles and no re-processing, job is complete
        if not new_articles and total_reprocessed == 0:
            logger.info("No new articles found and no re-processing needed. Job completed.")
            # Record the idle run so pipeline accounting sees "no work" cycles
            # distinct from zero-output failures.
            record_run_outcome(
                fetched_new=0,
                inserted=0,
                insert_updated=0,
                insert_failed=0,
                analysis_failed=0,
                reprocessed=0,
                execution_time=datetime.now(UTC),
            )
            return

        # Stage 3 & 4: Process articles in batches (only if there are new articles)
        # Determine batch size and split articles if needed (Requirement 12.1, 12.5)
        batch_size = settings.batch_size
        total_articles = len(new_articles)

        # Initialize aggregated results
        total_inserted = 0
        total_updated = 0
        total_failed = 0
        total_analysis_failed = 0
        num_batches = 0

        # Only process batches if there are new articles
        if total_articles > 0:
            # Split into batches if article count exceeds threshold
            if total_articles > settings.batch_split_threshold:
                logger.info(
                    f"Article count ({total_articles}) exceeds threshold ({settings.batch_split_threshold}). "
                    f"Splitting into batches of {batch_size} articles."
                )

            # Calculate number of batches
            num_batches = (total_articles + batch_size - 1) // batch_size  # Ceiling division

            logger.info(f"Processing {total_articles} articles in {num_batches} batch(es)")

            # Process each batch (Requirement 12.6, 12.7)
            for batch_idx in range(num_batches):
                batch_start_time = datetime.now(UTC)

                # Calculate batch slice
                start_idx = batch_idx * batch_size
                end_idx = min(start_idx + batch_size, total_articles)
                batch_articles = new_articles[start_idx:end_idx]

                logger.info(
                    f"Processing batch {batch_idx + 1}/{num_batches}: "
                    f"articles {start_idx + 1}-{end_idx} of {total_articles}"
                )

                # Stage 3: Analyze articles with LLM
                logger.info(
                    f"Stage 3 (Batch {batch_idx + 1}): Analyzing {len(batch_articles)} articles with LLM"
                )
                await read_articles(llm, batch_articles)
                analyzed_articles = await llm.evaluate_batch(batch_articles)

                logger.info(f"LLM analysis completed for batch {batch_idx + 1}")

                # Stage 4: Insert articles into database with retry logic
                logger.info(f"Stage 4 (Batch {batch_idx + 1}): Inserting articles into database")

                # Filter out articles without tinkering_index (LLM analysis failed)
                valid_articles = [a for a in analyzed_articles if a.tinkering_index is not None]
                skipped_count = len(analyzed_articles) - len(valid_articles)
                # Analysis failures are counted explicitly, never folded into
                # generic skips: an invisible filter is how silent data loss
                # hid for four months in 2026 (final-project observability).
                total_analysis_failed += skipped_count
                if skipped_count > 0:
                    logger.warning(
                        f"Skipped {skipped_count} articles without tinkering_index "
                        f"(counted as analysis_failed)"
                    )

                # Generate embeddings in batch for articles that don't have one
                articles_needing_embedding = [a for a in valid_articles if not a.embedding]
                if articles_needing_embedding:
                    try:
                        from app.services.voyage_embedding import embed_texts

                        texts = [
                            f"{a.title} {a.ai_summary or ''}" for a in articles_needing_embedding
                        ]
                        embeddings = await embed_texts(texts)
                        for article, emb in zip(articles_needing_embedding, embeddings):
                            if emb:
                                article.embedding = emb
                        logger.info(
                            "Generated embeddings for %d/%d articles",
                            sum(1 for e in embeddings if e),
                            len(articles_needing_embedding),
                        )
                    except Exception as emb_exc:
                        logger.warning("Embedding generation failed, skipping: %s", emb_exc)

                # Convert to dicts for insert
                articles_to_insert = []
                for article in valid_articles:
                    articles_to_insert.append(
                        {
                            "title": article.title,
                            "url": str(article.url),
                            "feed_id": str(article.feed_id),
                            "published_at": (
                                article.published_at.isoformat() if article.published_at else None
                            ),
                            "tinkering_index": article.tinkering_index,
                            "ai_summary": article.ai_summary,
                            "actionable_takeaway": article.ai_analysis.actionable_takeaway
                            if article.ai_analysis
                            else None,
                            "embedding": article.embedding,
                            "category": article.category,
                            "content_type": article.content_type,
                            "content": article.content,
                            "reading_guide": article.reading_guide,
                        }
                    )

                # Skip database insertion if no valid articles
                if not articles_to_insert:
                    logger.warning(
                        f"No valid articles to insert in batch {batch_idx + 1} (all LLM analyses failed)"
                    )
                    continue

                # Insert articles with UPSERT logic and retry on failure
                batch_result = None
                for attempt in range(3):  # Max 3 retries (Requirement 9.3)
                    try:
                        batch_result = await supabase.insert_articles(articles_to_insert)
                        break  # Success, exit retry loop
                    except SupabaseServiceError as e:
                        retry_delay = (
                            2**attempt
                        )  # Exponential backoff: 1s, 2s, 4s (Requirement 9.3)
                        logger.error(
                            f"Database connection failed during article insertion (attempt {attempt + 1}/3): {e}",
                            exc_info=True,
                        )

                        if attempt < 2:  # Not the last attempt
                            logger.info(f"Retrying in {retry_delay} seconds...")
                            await asyncio.sleep(retry_delay)
                        else:
                            # All retries failed (Requirement 9.2, 9.4): there is NO
                            # in-memory cache — these articles are lost for this run.
                            # They are recovered on a later cycle when the RSS feed
                            # re-feeds them (they look new again after dedup window)
                            # or by the Stage 2.5 unanalyzed-articles re-processing.
                            logger.error(
                                f"All database retry attempts failed during article "
                                f"insertion. {len(articles_to_insert)} analyzed articles "
                                f"could NOT be persisted this cycle (affected URLs will "
                                f"re-enter via RSS re-feed or Stage 2.5 re-processing).",
                                exc_info=True,
                            )
                            _scheduler_health["last_unpersisted_articles"] = len(articles_to_insert)
                            return  # Skip current execution (Requirement 9.4)

                # Aggregate batch results
                total_inserted += batch_result.inserted_count
                total_updated += batch_result.updated_count
                total_failed += batch_result.failed_count

                # Stage 4.5: Write article_classifications for newly inserted articles
                # (background, failure does not affect main pipeline)
                try:
                    _LEARNING_VALUE = {
                        "tutorial": 0.85,
                        "guide": 0.75,
                        "project": 0.80,
                        "reference": 0.60,
                        "opinion": 0.40,
                        "news": 0.25,
                    }

                    def _to_difficulty(ti: int) -> int:
                        if ti <= 1:
                            return 1
                        if ti <= 2:
                            return 2
                        if ti <= 4:
                            return 3
                        return 4

                    inserted_urls = [a["url"] for a in articles_to_insert if a.get("content_type")]
                    if inserted_urls:
                        id_resp = (
                            supabase.client.table("articles")
                            .select("id, url, content_type, tinkering_index")
                            .in_("url", inserted_urls)
                            .execute()
                        )
                        for row in id_resp.data or []:
                            ct = row.get("content_type")
                            ti = row.get("tinkering_index") or 3
                            if not ct:
                                continue
                            try:
                                supabase.client.table("article_classifications").insert(
                                    {
                                        "article_id": row["id"],
                                        "content_type": ct,
                                        "difficulty_level": _to_difficulty(ti),
                                        "learning_value_score": _LEARNING_VALUE.get(ct, 0.5),
                                        "confidence_score": 0.8,
                                        "educational_features": {
                                            "has_code_examples": ct in ("tutorial", "project"),
                                            "has_step_by_step": ct == "tutorial",
                                            "has_practical_exercises": ct
                                            in ("tutorial", "project"),
                                            "has_visual_aids": False,
                                            "estimated_reading_time": 10,
                                            "prerequisite_skills": [],
                                        },
                                        "estimated_reading_time": 10,
                                        "prerequisite_skills": [],
                                    }
                                ).execute()
                            except Exception:
                                pass  # Ignore duplicates
                except Exception as cls_exc:
                    logger.warning(
                        "article_classifications write failed (non-critical): %s", cls_exc
                    )

                # Log batch processing time (Requirement 12.6)
                batch_end_time = datetime.now(UTC)
                batch_duration = (batch_end_time - batch_start_time).total_seconds()

                logger.info(
                    f"Batch {batch_idx + 1}/{num_batches} completed in {batch_duration:.2f}s. "
                    f"Inserted: {batch_result.inserted_count}, "
                    f"Updated: {batch_result.updated_count}, "
                    f"Failed: {batch_result.failed_count}"
                )

                # Clean up memory between batches (Requirement 12.4)
                # Explicitly delete batch variables to free memory
                del batch_articles
                del analyzed_articles
                del articles_to_insert

                # Force garbage collection between batches for large datasets
                if num_batches > 1:
                    import gc

                    gc.collect()

        # Use aggregated results for final logging
        batch_result = BatchResult(
            inserted_count=total_inserted,
            updated_count=total_updated,
            failed_count=total_failed,
            failed_articles=[],
        )

        # Stage 5: Trigger proactive recommendation DMs for newly inserted articles
        if total_inserted > 0:
            try:
                from app.tasks.proactive_recommendation import proactive_recommendation_job

                # Fetch IDs of articles inserted since job started
                new_ids_resp = (
                    supabase.client.table("articles")
                    .select("id")
                    .gte("created_at", job_start_time.isoformat())
                    .execute()
                )
                new_article_ids = [r["id"] for r in (new_ids_resp.data or [])]
                await proactive_recommendation_job(new_article_ids)
            except Exception as exc:
                logger.error("Proactive recommendation job failed: %s", exc, exc_info=True)

        # Stage 5.5: Self-healing background backfill for historical articles
        try:
            logger.info("Starting automated background backfill for historical articles...")
            backfill_resp = (
                supabase.client.table("articles")
                .select("id, title, url, published_at, tinkering_index, ai_summary, feed_id")
                .is_("actionable_takeaway", "null")
                .order("published_at", desc=True)
                .limit(5)
                .execute()
            )
            articles_to_backfill = backfill_resp.data or []
            if articles_to_backfill:
                logger.info(
                    f"Found {len(articles_to_backfill)} articles needing backfill. Processing..."
                )
                for idx, a in enumerate(articles_to_backfill):
                    if idx > 0:
                        await asyncio.sleep(2)

                    from app.schemas.article import ArticleSchema

                    article_obj = ArticleSchema(
                        id=a["id"],
                        title=a["title"],
                        url=a["url"],
                        feed_id=a["feed_id"],
                        feed_name="",
                        category="",
                        content_preview=a.get("ai_summary") or "",
                    )
                    analysis = await llm.evaluate_article(article_obj)
                    if analysis:
                        supabase.client.table("articles").update(
                            {
                                "actionable_takeaway": analysis.actionable_takeaway,
                                "content_type": analysis.content_type,
                            }
                        ).eq("id", a["id"]).execute()
                logger.info(
                    f"Automated backfill successfully completed for {len(articles_to_backfill)} articles."
                )
        except Exception as bf_err:
            logger.warning(
                f"Automated background backfill failed (will retry in next run): {bf_err}"
            )

        # Stage 6: Log final statistics (Requirement 12.7)
        job_end_time = datetime.now(UTC)
        job_duration = (job_end_time - job_start_time).total_seconds()

        logger.info(
            f"Background fetch job completed successfully. "
            f"Total duration: {job_duration:.2f}s, "
            f"Feeds processed: {len(feeds)}, "
            f"New articles found: {len(new_articles)}, "
            f"Articles processed: {total_articles}, "
            f"Articles re-processed: {total_reprocessed}, "
            f"Batches: {num_batches}, "
            f"Database results - Inserted: {total_inserted}, "
            f"Updated: {total_updated}, "
            f"Failed: {total_failed}"
        )

        # Log warnings if failure rates are high
        if total_failed > 0:
            failure_rate = total_failed / total_articles
            if failure_rate > 0.3:
                logger.warning(
                    f"High database insertion failure rate: {total_failed}/{total_articles} "
                    f"({failure_rate:.1%}) failed"
                )

        # Update health tracking (Requirement 10.2, 10.3, 10.4)
        record_run_outcome(
            fetched_new=total_articles,
            inserted=total_inserted,
            insert_updated=total_updated,
            insert_failed=total_failed,
            analysis_failed=total_analysis_failed,
            reprocessed=total_reprocessed,
            execution_time=job_end_time,
        )

    except SupabaseServiceError as e:
        # Database errors are already logged in retry loops above
        # Log critical error and continue to next execution (Requirement 9.5, 9.6)
        logger.critical(
            f"Database error during background fetch job: {e}",
            exc_info=True,  # Full stack trace (Requirement 9.2)
        )
    except Exception as e:
        # Catch all other exceptions to prevent scheduler crash (Requirement 9.1, 9.5)
        logger.critical(
            f"Unexpected error during background fetch job: {e}",
            exc_info=True,  # Full stack trace (Requirement 9.2)
        )
    finally:
        # Ensure scheduler continues to next execution (Requirement 9.6)
        logger.info(
            "Background fetch job execution completed. Scheduler will continue to next scheduled execution."
        )
        try:
            from app.tasks.scheduler import memory_cleanup_job

            memory_cleanup_job()
        except Exception as cleanup_err:
            logger.warning(f"Failed to run memory cleanup: {cleanup_err}")
