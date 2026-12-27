"""
Proactive Recommendation Job

Only explicitly watched announcements interrupt between scheduled digests.
The event ranker also serves the on-demand /recommend_now command.
Requirements: 1.1-1.5, 4.1-4.3
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from app.core.config import get_settings
from app.qa_agent.proactive_learning.preference_model import category_weights as parse_weights
from app.qa_agent.proactive_learning.weight_adjuster import WeightAdjuster
from app.services.discovery import Discovery, recall
from app.services.discovery_matching import evidence, match
from app.services.discovery_stage import current_stage
from app.services.dm_notification_service import DMNotificationService, digest_reason
from app.services.event_aggregation import MIN_EVENT_SCORE
from app.services.recommendation_reason import generate_reason
from app.services.stack_service import mentions
from app.services.supabase_service import SupabaseService
from app.services.today_picks import (
    PickReason,
    TodayPick,
    group_stories,
    recent_deliveries,
    subscribed_rows,
)

logger = logging.getLogger(__name__)

TOP_N = 5
LEARNING_PATH_SLOTS = 3  # Max articles from learning path per DM
PREFERENCE_SLOTS = 2  # Remaining slots from preference model
MIN_RATINGS_FOR_PERSONALIZATION = 5


def _collect_delivered_article_ids(items: list[dict]) -> list[str]:
    """Representative + corroborating source article ids from event payloads
    (single-source/legacy items contribute their one id)."""
    ids: list[str] = []
    for item in items or []:
        art = item.get("article") or {}
        if rep := art.get("id"):
            ids.append(rep)
        for s in art.get("sources") or []:
            sid = s.get("article_id")
            if sid and sid not in ids:
                ids.append(sid)
    return [i for i in ids if i]


async def _record_event_deliveries(
    supabase: SupabaseService, user_id: str, delivered_item_ids: list[str]
) -> None:
    """Record additional source links actually shown, never overwrite another delivery."""
    if not delivered_item_ids:
        return
    rows = [
        {
            "user_id": user_id,
            "article_id": aid,
            "notification_type": "proactive_dm",
            "sent_at": datetime.now(UTC).isoformat(),
        }
        for aid in delivered_item_ids
    ]
    try:
        (
            supabase.client.table("dm_sent_articles")
            .upsert(rows, on_conflict="user_id,article_id", ignore_duplicates=True)
            .execute()
        )
        logger.info(
            "Recorded %d proactive deliveries to dm_sent_articles for user %s",
            len(rows),
            user_id,
        )
    except Exception as exc:  # noqa: BLE001 - ledger best-effort
        logger.warning("Failed to record dm_sent_articles for %s: %s", user_id, exc)


def _event_reason(event: dict) -> str:
    """Human-readable reason citing multi-source corroboration + score."""
    names = list(
        dict.fromkeys(s["feed_name"] for s in event.get("sources", []) if s.get("feed_name"))
    )
    n = len(names)
    parts = []
    if n > 1:
        feeds = "、".join(names[:3])
        parts.append(f"共 {n} 個來源報導（{feeds}）")
    bd = (event.get("score_breakdown") or {}).get("preference")
    if isinstance(bd, (int, float)) and bd >= 0.6:
        parts.append("高度符合你的偏好主題")
    if not parts:
        parts.append("技術深度與時效兼具的精選事件")
    base = "；".join(parts)
    return base


# ---------------------------------------------------------------------------
# Send-time dedupe against the dm_sent_articles ledger.
#
# Audit context: _record_event_deliveries writes this ledger after each push,
# but until now nothing on the proactive side READ it back — an event whose
# second source only lands in a later fetch cycle was re-pushed as a whole
# new event. The digest path already consults the ledger
# (_mixins/article_mixin.py); this closes the proactive side.


def _dedup_lookback_days() -> int:
    """Lookback window for the send-time dedupe (EVENT_DEDUP_LOOKBACK_DAYS)."""
    try:
        days = int(get_settings().event_dedup_lookback_days)
    except (TypeError, ValueError):
        days = 7
    return max(0, days)


async def _fetch_recently_sent_article_ids(
    supabase: SupabaseService, user_id: str, discord_id: str, candidates: list[dict]
) -> list[str]:
    """article_ids delivered to this user within EVENT_DEDUP_LOOKBACK_DAYS.

    Fail-open like the digest path in article_mixin: when the ledger query
    fails we log a warning and return [] so delivery availability never
    depends on the dedupe index. (The write side is best-effort too.)
    """
    cutoff = datetime.now(UTC) - timedelta(days=_dedup_lookback_days())
    try:
        return list(
            await asyncio.to_thread(recent_deliveries, supabase.client, user_id, cutoff, candidates)
        )
    except Exception as exc:  # noqa: BLE001 - ledger best-effort
        logger.warning(
            "dm_sent_articles lookup failed for %s (send-time dedupe disabled for this cycle): %s",
            discord_id or user_id,
            exc,
        )
        return []


def _split_already_sent_events(payloads: list[dict], sent_ids: list[str]) -> tuple[list[dict], int]:
    """Event-granularity dedupe: drop events whose representative OR any
    source id was already delivered inside the lookback window.

    Returns (kept_payloads, skipped_count) so the skip volume can be booked
    into the suppress metrics alongside suppressed_below_threshold.
    """
    if not sent_ids:
        return list(payloads), 0
    sent = set(sent_ids)
    kept: list[dict] = []
    skipped = 0
    for payload in payloads:
        art = payload.get("article") or {}
        member_ids = [art.get("id")] + [
            s.get("article_id") for s in art.get("sources") or [] if isinstance(s, dict)
        ]
        if any(mid and mid in sent for mid in member_ids):
            skipped += 1
        else:
            kept.append(payload)
    return kept, skipped


def _legacy_normalized_score(article: dict) -> float:
    """Normalize the legacy arm's own scoring scale to [0, 1].

    WeightAdjuster emits `preference_score` (0.6*ti/10 + 0.4*pref_weight),
    _score_by_summary bounds its boost to 1.0; the bare tinkering_index arm
    has no normalized score, so ti/5 is used as its proxy.
    """
    ps = article.get("preference_score")
    if isinstance(ps, (int, float)):
        return min(1.0, max(0.0, float(ps)))
    ti = article.get("tinkering_index")
    if isinstance(ti, (int, float)):
        return min(1.0, max(0.0, float(ti) / 5.0))
    return 0.0


async def retry_recent_watches() -> None:
    await proactive_recommendation_job(None)


async def proactive_recommendation_job(new_article_ids: list[str] | None) -> None:
    """
    Triggered after background_fetch_job completes.

    Args:
        new_article_ids: IDs of articles inserted in this fetch cycle.
                          Empty skips the job; None checks deferred watches.
    """
    if new_article_ids == [] or not get_settings().enable_dm_listener:
        logger.info("Proactive recommendation: no new articles, skipping.")
        return

    supabase = SupabaseService()

    # Only users who asked for release/open-source alerts. The sender rechecks
    # current preferences, subscription scope and instructions.
    try:
        client: Any = supabase.client
        resp = (
            client.table("users")
            .select(
                "id, discord_id, last_proactive_dm_at, proactive_dm_frequency_hours,"
                "discovery_memories!inner(kind)"
            )
            .eq("dm_notifications_enabled", True)
            .in_("discovery_memories.kind", ["watch", "open_source"])
            .execute()
        )
        users = resp.data or []
    except Exception as exc:
        logger.error("Failed to fetch DM-enabled users: %s", exc)
        return

    if not users:
        logger.info("No users with DM enabled, skipping proactive recommendation.")
        return

    from app.bot.client import bot

    if not bot.is_ready():
        logger.warning("Bot not ready, skipping proactive recommendation DMs.")
        return

    service = DMNotificationService(bot)
    watch_ids = set(new_article_ids) if new_article_ids is not None else None

    for user in users:
        discord_id = user["discord_id"]

        try:
            frequency_hours = user.get("proactive_dm_frequency_hours") or 20
            if last_dm := user.get("last_proactive_dm_at"):
                last_dm_dt = datetime.fromisoformat(last_dm.replace("Z", "+00:00"))
                if datetime.now(UTC) - last_dm_dt < timedelta(hours=frequency_hours):
                    continue
            if watch_ids is not None:
                await service.send_personalized_digest(discord_id, watch_ids=watch_ids)
            else:
                # Cover a full cooldown plus a day for quiet hours and the reader.
                days = max(2, (frequency_hours + 23) // 24 + 1)
                await service.send_personalized_digest(discord_id, watch_days=days)
        except Exception as exc:  # one bad recipient must not stop the rest
            logger.error("Failed to send proactive DM to %s: %s", discord_id, exc, exc_info=True)


async def manual_recommendations(
    supabase: SupabaseService, user_id: str, discord_id: str, min_depth: int
) -> list[dict]:
    """Keep the on-demand event ranker, but use the same sources and evidence as digests."""
    client: Any = supabase.client
    rows = await asyncio.to_thread(
        subscribed_rows, client, user_id, datetime.now(UTC), 7, for_digest=True, min_depth=min_depth
    )
    if not rows:
        return []
    story, _ = group_stories(rows)
    read = (
        client.table("reading_list")
        .select("article_id")
        .eq("user_id", user_id)
        .in_("status", ["Read", "Archived"])
        .execute()
    ).data
    blocked = {story.get(item["article_id"]) for item in read}
    candidates = {
        r["id"]: TodayPick(
            **r,
            category=r["feeds"]["category"],
            feed_name=r["feeds"]["name"],
            related_ids=[aid for aid, key in story.items() if key == story[r["id"]]],
        )
        for r in rows
        if story[r["id"]] not in blocked and evidence(r).strip()
    }
    # Bound the vector lookup and keep previously delivered IDs in the input
    # so a new source for a previously sent event can still be recognized.
    articles = [
        {**p.model_dump(mode="json", by_alias=False), "related_ids": p.related_ids}
        for p in list(candidates.values())[:100]
    ]
    profile = await asyncio.to_thread(recall, client, user_id, datetime.now(UTC))
    items = await _build_recommendations(
        supabase, None, user_id, discord_id, articles, profile=profile
    )
    for item in items:
        pick = candidates[item["article"]["id"]]
        item["pick"] = pick
        item["learning_enabled"] = profile.learning_enabled
        if item.get("delivery_kind") == "learning_path":
            continue
        hit = match(profile.memories, pick.model_dump(by_alias=False))
        if hit and hit.kind != "avoid":
            pick.reason = PickReason(kind=hit.kind, value=hit.term)
            item["reason"] = digest_reason(pick) or item["reason"]
    return items


async def _build_recommendations(
    supabase: SupabaseService,
    adjuster: WeightAdjuster | None,
    user_id: str,
    discord_id: str,
    new_articles: list[dict],
    *,
    profile: Discovery | None = None,
) -> list[dict]:
    """Score articles and build recommendation payload for one user."""
    client: Any = supabase.client
    discovery = profile or await asyncio.to_thread(recall, client, user_id, datetime.now(UTC))
    hidden = {str(item.article_id) for item in discovery.feedback}
    signals = discovery.signals
    matches = {r["id"]: match(discovery.memories, r) for r in new_articles}
    new_articles = [
        row
        for row in new_articles
        if not hidden.intersection(row.get("related_ids") or [row["id"]])
        and not ((hit := matches[row["id"]]) and hit.kind == "avoid")
        and (hit or signals[row.get("category", "")] > -2)
    ]
    if not new_articles:
        return []
    # Explicit choices remain active when inferred learning is paused.
    rating_history: list[dict] = []
    preference_summary = None
    pref_row: dict = {}
    if discovery.learning_enabled:
        try:
            rating_history = (
                client.table("reading_list")
                .select("rating, articles(category)")
                .eq("user_id", user_id)
                .not_.is_("rating", "null")
                .order("updated_at", desc=True)
                .limit(50)
                .execute()
            ).data or []
            pref_row = (
                client.table("preference_model")
                .select("preference_summary, category_weights")
                .eq("user_id", user_id)
                .single()
                .execute()
            ).data or {}
            preference_summary = pref_row.get("preference_summary")
        except Exception as exc:
            logger.debug("No preference history for %s: %s", discord_id, exc)

    # P1 (2026-12): event-level aggregation runs FIRST and owns the payload
    # when enabled. Legacy per-article scoring below is only reached when
    # aggregation is disabled or fails (kept verbatim for A/B comparisons).
    category_weights: dict[str, float] | None = None
    try:
        from app.services.event_aggregation import (
            aggregate_and_rank,
            settings_event_aggregation_enabled,
        )

        if not settings_event_aggregation_enabled():
            raise RuntimeError("EVENT_AGGREGATION_ENABLED=0 (legacy path requested)")

        raw_weights = parse_weights(pref_row.get("category_weights"))

        if not raw_weights and rating_history:
            weights: dict[str, float] = {}
            for r in rating_history:
                cat = ((r.get("articles") or {}) or {}).get("category") or ""
                if cat:
                    weights[cat] = weights.get(cat, 0) + (r.get("rating") or 0)
            max_w = max(weights.values()) if weights else 0
            if max_w > 0:
                raw_weights = {k: v / max_w for k, v in weights.items()}
        for category, delta in signals.items():
            raw_weights[category] = min(1, max(0, raw_weights.get(category, 0.15) + delta * 0.2))
        category_weights = raw_weights or None

        enriched = list(new_articles)
        ids = [a.get("id") for a in new_articles if a.get("id")]
        if ids:
            emb_resp = (
                client.table("articles")
                .select("id, embedding, content_type, published_at")
                .in_("id", ids)
                .execute()
            )
            emb_map = {r["id"]: r for r in (emb_resp.data or [])}
            enriched = [
                {
                    **a,
                    **{k: v for k, v in emb_map.get(a.get("id"), {}).items() if v is not None},
                }
                for a in new_articles
            ]

        agg = aggregate_and_rank(
            enriched,
            category_weights=category_weights,
            preference_summary=preference_summary or "",
            top_n=len(enriched),
        )

        event_payloads: list[dict] = [
            {
                "article": {
                    "id": ev["representative_article_id"],
                    "title": ev["title"],
                    "url": ev["url"],
                    "category": ev["category"],
                    "content_type": ev.get("content_type"),
                    "tinkering_index": ev.get("tinkering_index"),
                    "ai_summary": ev.get("ai_summary"),
                    "published_at": ev.get("published_at"),
                    "n_sources": ev["n_sources"],
                    "sources": ev["sources"],
                    "event_score": ev["score"],
                    "score_breakdown": ev["score_breakdown"],
                    "event_id": ev["event_id"],
                },
                # Delivery lane bookkeeping: scored events passed the quality
                # gate and own the score-based reason; learning-path fills are
                # a separate lane accounted separately below.
                "delivery_kind": "scored_event",
                "reason": _event_reason(ev),
                "user_id": user_id,
            }
            for ev in agg["events"]
        ]

        # Send-time dedupe (audit fix): consult the user's dm_sent_articles
        # ledger so an event whose sources straddle two fetch cycles is not
        # re-pushed whole. Skips are booked into the same suppress metrics.
        sent_ids = await _fetch_recently_sent_article_ids(
            supabase, user_id, discord_id, new_articles
        )
        used_ids = set(sent_ids)
        for item in event_payloads:
            if used_ids.intersection(_collect_delivered_article_ids([item])):
                used_ids.update(_collect_delivered_article_ids([item]))
        event_payloads, dedup_skipped = _split_already_sent_events(event_payloads, sent_ids)
        event_payloads.sort(key=lambda item: matches.get(item["article"]["id"]) is None)
        event_payloads = event_payloads[:TOP_N]

        # Learning-path parity (behaviour kept from legacy path): mix up to
        # LEARNING_PATH_SLOTS matched articles into remaining slots. These
        # entries did NOT pass the event score gate — they are tagged as a
        # separate delivery lane ("learning_path") and never justified with
        # scoring language in their reason.
        try:
            learning_items = await _get_learning_path_articles(supabase, user_id, new_articles)
        except Exception as lp_exc:  # noqa: BLE001 - supplementary only
            logger.debug("Learning path merge skipped for %s: %s", user_id, lp_exc)
            learning_items = []

        used_ids.update(_collect_delivered_article_ids(event_payloads))
        learning_fills = 0
        for item in learning_items[:LEARNING_PATH_SLOTS]:
            if len(event_payloads) >= TOP_N:
                break
            art_id = (item.get("article") or {}).get("id")
            if not art_id or art_id in used_ids:
                continue
            event_payloads.append({**item, "delivery_kind": "learning_path"})
            used_ids.add(art_id)
            learning_fills += 1

        metrics = {
            **agg["metrics"],
            "suppressed_already_sent": dedup_skipped,
            "learning_path_fills": learning_fills,
        }
        logger.info(
            "Event aggregation for user %s: %d→%d events (%d collapsed, "
            "%d suppressed below %.2f, %d suppressed already-sent) — "
            "delivering %d scored events + %d learning-path fills",
            discord_id,
            metrics["articles_in"],
            metrics["events_out_before_threshold"],
            metrics["duplicates_collapsed"],
            metrics["suppressed_below_threshold"],
            metrics["threshold"],
            metrics["suppressed_already_sent"],
            len(event_payloads) - learning_fills,
            learning_fills,
        )

        return event_payloads
    except Exception as agg_exc:  # noqa: BLE001 - fall back to legacy path
        logger.warning(
            "Event aggregation unavailable for %s; using legacy ranking: %s",
            discord_id,
            agg_exc,
        )

    # --- legacy per-article ranking (unchanged semantics, lazy scoring) ---- #
    has_enough_history = len(rating_history) >= MIN_RATINGS_FOR_PERSONALIZATION
    has_summary = bool(preference_summary)

    if has_enough_history:
        scored = await (adjuster or WeightAdjuster()).score_articles(user_id, new_articles)
    elif preference_summary:
        # Use preference_summary to boost articles matching keywords
        scored = _score_by_summary(new_articles, preference_summary)
    else:
        # Fall back to tinkering_index
        scored = sorted(
            new_articles,
            key=lambda a: a.get("tinkering_index") or 0,
            reverse=True,
        )

    used_ids = set(
        await _fetch_recently_sent_article_ids(supabase, user_id, discord_id, new_articles)
    )
    top_articles = [a for a in scored if a["id"] not in used_ids]
    top_articles.sort(key=lambda a: matches.get(a["id"]) is None)
    top_articles = top_articles[:TOP_N]
    if not top_articles:
        return []

    # Quality gate for the fallback arm. NOTE: this gate reuses MIN_EVENT_SCORE
    # even though the legacy arm scores on a DIFFERENT scale than the event
    # layer (WeightAdjuster: 0.6*(ti/10) + 0.4*pref_weight vs the event blend
    # of preference/importance/freshness). Same constant, approximately the
    # same "quality bar" intent — recalibrate both against real corpus data
    # before tightening. Regression guard: when gating empties a non-empty
    # candidate set, the blocked score distribution is logged so the next
    # calibration round has evidence instead of guesswork.
    gated: list[dict] = []
    blocked: list[tuple[float, dict]] = []
    for article in top_articles:
        norm = _legacy_normalized_score(article)
        if norm >= MIN_EVENT_SCORE:
            gated.append(article)
        else:
            blocked.append((norm, article))
    if not gated and blocked:
        dist = ", ".join(f"{s:.2f}" for s in sorted((s for s, _ in blocked), reverse=True))
        logger.warning(
            "Legacy fallback gate (min_score=%.2f) vetoed ALL %d candidates; "
            "blocked preference/normalized scores: [%s]",
            MIN_EVENT_SCORE,
            len(blocked),
            dist,
        )

    # Try to mix in learning path articles
    learning_items = await _get_learning_path_articles(supabase, user_id, new_articles)

    result: list[dict] = []

    # Add learning path articles first (separate lane from scored picks; see
    # delivery_kind tagging on the aggregation branch)
    for item in learning_items[:LEARNING_PATH_SLOTS]:
        if item["article"]["id"] in used_ids:
            continue
        result.append(item)
        used_ids.add(item["article"]["id"])

    # Fill remaining slots with preference-based articles that passed the gate
    for article in gated:
        if len(result) >= TOP_N:
            break
        if article.get("id") in used_ids:
            continue
        if has_enough_history or has_summary:
            reason = generate_reason(article, rating_history, preference_summary)
        else:
            reason = "這篇技術深度較高，符合本平台的精選標準"
        result.append({"article": article, "reason": reason, "user_id": user_id})
        used_ids.add(article["id"])

    return result


def _score_by_summary(articles: list[dict], summary: str) -> list[dict]:
    """Boost articles whose category/title keywords appear in the preference summary."""
    summary_lower = summary.lower()
    scored = []
    for article in articles:
        base = (article.get("tinkering_index") or 5) / 10.0
        text = ((article.get("category") or "") + " " + (article.get("title") or "")).lower()
        keywords = [w for w in text.split() if len(w) > 3]
        boost = sum(0.1 for kw in keywords if kw in summary_lower)
        scored.append({**article, "preference_score": round(min(1.0, base + boost), 3)})
    scored.sort(key=lambda a: a["preference_score"], reverse=True)
    return scored


async def _get_learning_path_articles(
    supabase: SupabaseService,
    user_id: str,
    new_articles: list[dict],
) -> list[dict]:
    """Return articles from new_articles that match the user's active learning path stage."""
    try:
        # Get active learning goals
        client: Any = supabase.client
        goals_resp = (
            client.table("learning_goals")
            .select("id, title")
            .eq("user_id", user_id)
            .eq("status", "active")
            .limit(1)
            .execute()
        )
        if not goals_resp.data:
            return []

        goal = goals_resp.data[0]
        goal_id = goal["id"]
        goal_title = goal["title"]
        stage_name, skills, done = await asyncio.to_thread(current_stage, client, user_id, goal_id)
        if not skills:
            return []

        # Filter new_articles by keyword match
        matched = []
        for article in new_articles:
            text = f"{article.get('title')} {article.get('category')}"
            if article.get("id") not in done and mentions(text, skills):
                reason = f"符合你的「{goal_title}」學習路徑 - {stage_name} 階段"
                matched.append({"article": article, "reason": reason, "user_id": user_id})

        return matched[:LEARNING_PATH_SLOTS]

    except Exception as exc:
        logger.warning("Could not fetch learning path articles for %s: %s", user_id, exc)
        return []
