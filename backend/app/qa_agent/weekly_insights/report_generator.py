"""
Insight Report Generator

Orchestrates the full weekly insights pipeline and persists the report.
Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 6.1, 6.2, 6.3
"""

import asyncio
import contextlib
import json
import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from app.services.supabase_service import SupabaseService

from .article_analyzer import ArticleAnalyzer
from .article_collector import ArticleCollector
from .personalization_engine import PersonalizationEngine
from .theme_clusterer import ThemeClusterer
from .trend_detector import TrendDetector

logger = logging.getLogger(__name__)

# A running job refreshes started_at; a pending record silent for longer than
# STALE_PENDING_MINUTES belongs to a process that died. Run time itself has no
# fixed bound because article analysis is paced to protect the Groq quota.
HEARTBEAT_SECONDS = 60
STALE_PENDING_MINUTES = 10

# The event loop only keeps weak references to tasks; hold them until done.
_background_tasks: set[asyncio.Task[None]] = set()


def is_stale(row: dict[str, Any], now: datetime | None = None) -> bool:
    """Whether a pending record has stopped making progress."""
    started_at = row.get("started_at") or row.get("created_at")
    if not started_at:
        return True
    cutoff = (now or datetime.now(UTC)) - timedelta(minutes=STALE_PENDING_MINUTES)
    return datetime.fromisoformat(started_at.replace("Z", "+00:00")) <= cutoff


class InsightReportGenerator:
    """Orchestrates the weekly insights pipeline."""

    def __init__(self, supabase_service: SupabaseService | None = None):
        self.supabase = supabase_service or SupabaseService()
        self.collector = ArticleCollector(self.supabase)
        self.analyzer = ArticleAnalyzer()
        self.clusterer = ThemeClusterer()
        self.trend_detector = TrendDetector(self.supabase)
        self.personalization = PersonalizationEngine(self.supabase)

    async def generate(
        self,
        days: int = 7,
        end_date: datetime | None = None,
        user_id: str | None = None,
        pending_id: str | None = None,
    ) -> dict[str, Any]:
        """
        Run the full pipeline and return a structured insight report.

        Inserts a 'pending' row before starting (unless the caller already did)
        so that a restart can detect and resume interrupted jobs via
        resume_if_needed().
        """
        if end_date is None:
            end_date = datetime.now(UTC)
        start_date = end_date - timedelta(days=days)

        logger.info("Generating weekly insights report (%d days, user=%s)", days, user_id)

        if not pending_id:
            pending_id = await self._insert_pending(start_date, end_date, user_id=user_id)

        heartbeat = asyncio.create_task(self._heartbeat(pending_id)) if pending_id else None
        try:
            report = await self._run_pipeline(
                days=days, start_date=start_date, end_date=end_date, user_id=user_id
            )
            report["user_id"] = user_id
            report_id = await self._save_report(report, pending_id)
        except BaseException:
            # BaseException: a cancelled task must not stay 'pending' either.
            if pending_id:
                await self._update_status(pending_id, "failed")
            raise
        finally:
            if heartbeat:
                heartbeat.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await heartbeat

        report["id"] = report_id
        logger.info("Weekly insights report generated (id=%s)", report_id)
        return report

    async def start_background(
        self,
        days: int = 7,
        end_date: datetime | None = None,
        user_id: str | None = None,
    ) -> dict[str, Any]:
        """
        Start generation without waiting for it and return the job record.

        A user's job that is still running is returned instead of starting
        another one.
        """
        latest = await self.get_latest_job(user_id)
        if latest and latest["status"] == "pending":
            return latest

        end_date = end_date or datetime.now(UTC)
        pending_id = await self._insert_pending(
            end_date - timedelta(days=days), end_date, user_id=user_id
        )
        if not pending_id:
            raise RuntimeError("Could not create the weekly insights job record")

        task = asyncio.create_task(
            self._generate_in_background(days, end_date, user_id, pending_id)
        )
        _background_tasks.add(task)
        task.add_done_callback(_background_tasks.discard)
        return {
            "id": pending_id,
            "status": "pending",
            "article_count": 0,
            "created_at": datetime.now(UTC).isoformat(),
        }

    async def get_latest_job(self, user_id: str | None) -> dict[str, Any] | None:
        """The user's most recent record in any status; stale pending ones become failed."""
        query = self.supabase.client.table("weekly_insights").select(
            "id, status, article_count, created_at, started_at"
        )
        query = query.eq("user_id", user_id) if user_id else query.is_("user_id", "null")
        rows = query.order("created_at", desc=True).limit(1).execute().data or []
        if not rows:
            return None
        row = rows[0]
        if row["status"] == "pending" and is_stale(row):
            await self._update_status(row["id"], "failed")
            row["status"] = "failed"
        return {k: row.get(k) for k in ("id", "status", "article_count", "created_at")}

    async def _generate_in_background(
        self, days: int, end_date: datetime, user_id: str | None, pending_id: str
    ) -> None:
        try:
            await self.generate(
                days=days, end_date=end_date, user_id=user_id, pending_id=pending_id
            )
        except Exception as exc:
            logger.error("Weekly insights job %s failed: %s", pending_id, exc, exc_info=True)

    async def _heartbeat(self, report_id: str) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            try:
                self.supabase.client.table("weekly_insights").update(
                    {"started_at": datetime.now(UTC).isoformat()}
                ).eq("id", report_id).eq("status", "pending").execute()
            except Exception as exc:
                logger.warning("Failed to refresh weekly insights job: %s", exc)

    async def resume_if_needed(self) -> None:
        """
        Called at startup. Checks for:
        1. Stale 'pending' records (interrupted mid-generation) → re-run with same user_id
        2. Missing global report for the current week → generate now

        Failed records are left alone: the user can retry them from the web.
        """
        try:
            now = datetime.now(UTC)

            response = (
                self.supabase.client.table("weekly_insights")
                .select("id, status, started_at, period_start, period_end, user_id")
                .eq("status", "pending")
                .gte("started_at", (now - timedelta(hours=24)).isoformat())
                .execute()
            )
            rows = response.data or []

            for row in rows:
                if not is_stale(row, now):
                    continue
                logger.info(
                    "Resuming interrupted insights job (id=%s, user=%s)",
                    row["id"],
                    row.get("user_id"),
                )
                await self._update_status(row["id"], "failed")
                await self.generate(user_id=row.get("user_id"))
                return  # one at a time

            # Check if current week is missing a completed global report
            week_start = now - timedelta(days=now.weekday())
            week_start = week_start.replace(hour=0, minute=0, second=0, microsecond=0)

            response = (
                self.supabase.client.table("weekly_insights")
                .select("id")
                .eq("status", "completed")
                .is_("user_id", "null")
                .gte("period_end", week_start.isoformat())
                .limit(1)
                .execute()
            )
            if not (response.data or []):
                logger.info("No completed global report for current week — generating now")
                await self.generate()

        except Exception as exc:
            logger.error("resume_if_needed failed: %s", exc, exc_info=True)

    async def _run_pipeline(
        self,
        days: int,
        start_date: datetime,
        end_date: datetime,
        user_id: str | None,
    ) -> dict[str, Any]:
        # 1. Collect articles
        articles = await self.collector.collect_weekly_articles(days=days, end_date=end_date)
        if not articles:
            logger.warning("No articles found for the period")
            return self._empty_report(start_date, end_date)

        # 2. Analyze articles (extract themes/technologies)
        analyzed = await self.analyzer.analyze_articles(articles)

        # Fallback: apply keyword analysis to any article that has no themes
        analyzed = [a if a.get("themes") else self._keyword_analyze(a) for a in analyzed]

        # 3. Cluster themes
        clusters = self.clusterer.cluster(analyzed)

        # 4. Detect trends
        historical = await self.trend_detector.load_historical_counts()
        trends = self.trend_detector.detect_trends(analyzed, historical)

        # 5. Personalization (optional)
        missed_articles: list[dict[str, Any]] = []
        user_lang = "en"
        if user_id:
            interests = await self.personalization.get_user_interests(user_id)
            clusters = self.personalization.personalize_clusters(clusters, interests)
            missed_articles = self.personalization.get_missed_articles(analyzed, interests)
            user_lang = await self._get_user_language(user_id)

        # 6. Build executive summary
        top_themes = [c["name"] for c in clusters[:3]]
        rising_trends = [t["name"] for t in trends if t["direction"] == "rising"][:3]
        executive_summary = self._build_summary(
            len(articles), top_themes, rising_trends, lang=user_lang
        )

        # 7. Serialize clusters (strip full article lists for storage, keep top 3)
        clusters_serializable = [
            {
                "name": c["name"],
                "article_count": c["article_count"],
                "strength": c["strength"],
                "top_keywords": c["top_keywords"],
                "top_articles": [
                    {"id": a.get("id"), "title": a.get("title"), "url": a.get("url")}
                    for a in c.get("articles", [])[:3]
                ],
            }
            for c in clusters[:10]
        ]

        return {
            "period_start": start_date.isoformat(),
            "period_end": end_date.isoformat(),
            "article_count": len(articles),
            "executive_summary": executive_summary,
            "clusters": clusters_serializable,
            "trends": trends[:20],
            "missed_articles": [
                {
                    "id": a.get("id"),
                    "title": a.get("title"),
                    "url": a.get("url"),
                    "tinkering_index": a.get("tinkering_index"),
                }
                for a in missed_articles
            ],
            "trend_data": trends[:20],
            "created_at": datetime.now(UTC).isoformat(),
        }

    def _build_summary(
        self,
        article_count: int,
        top_themes: list[str],
        rising_trends: list[str],
        lang: str = "en",
    ) -> str:
        themes_str = ", ".join(top_themes) if top_themes else None
        trends_str = ", ".join(rising_trends) if rising_trends else None
        if lang.startswith("zh"):
            themes_part = f"主要主題：{themes_str}。" if themes_str else "涵蓋多元技術主題。"
            trends_part = f"上升趨勢：{trends_str}。" if trends_str else "本週無明顯新興趨勢。"
            return f"本週精選涵蓋 {article_count} 篇文章。{themes_part}{trends_part}"
        themes_part = f"Top themes: {themes_str}." if themes_str else "Covering various topics."
        trends_part = f"Rising trends: {trends_str}." if trends_str else "No clear emerging trends."
        return f"This week's digest covers {article_count} articles. {themes_part} {trends_part}"

    async def _get_user_language(self, user_id: str) -> str:
        """Fetch user's language preference from user_profiles table."""
        try:
            resp = (
                self.supabase.client.table("user_profiles")
                .select("language_preference")
                .eq("user_id", user_id)
                .single()
                .execute()
            )
            return (resp.data or {}).get("language_preference") or "en"
        except Exception:
            return "en"

    def _keyword_analyze(self, article: dict[str, Any]) -> dict[str, Any]:
        """
        Fallback keyword-based analysis when LLM is unavailable.
        Extracts themes/technologies from title + summary using simple keyword matching.
        """
        KEYWORD_MAP: dict[str, tuple[str, str]] = {
            "react": ("frontend", "React"),
            "vue": ("frontend", "Vue"),
            "angular": ("frontend", "Angular"),
            "next.js": ("frontend", "Next.js"),
            "typescript": ("frontend", "TypeScript"),
            "javascript": ("frontend", "JavaScript"),
            "css": ("frontend", "CSS"),
            "python": ("backend", "Python"),
            "rust": ("backend", "Rust"),
            "go": ("backend", "Go"),
            "java": ("backend", "Java"),
            "node": ("backend", "Node.js"),
            "fastapi": ("backend", "FastAPI"),
            "django": ("backend", "Django"),
            "docker": ("devops", "Docker"),
            "kubernetes": ("devops", "Kubernetes"),
            "ci/cd": ("devops", "CI/CD"),
            "github": ("devops", "GitHub"),
            "terraform": ("devops", "Terraform"),
            "llm": ("ai_ml", "LLM"),
            "gpt": ("ai_ml", "GPT"),
            "openai": ("ai_ml", "OpenAI"),
            "machine learning": ("ai_ml", "Machine Learning"),
            "deep learning": ("ai_ml", "Deep Learning"),
            "ai": ("ai_ml", "AI"),
            "neural": ("ai_ml", "Neural Networks"),
            "security": ("security", "Security"),
            "vulnerability": ("security", "Security"),
            "encryption": ("security", "Encryption"),
            "aws": ("cloud", "AWS"),
            "azure": ("cloud", "Azure"),
            "gcp": ("cloud", "GCP"),
            "cloud": ("cloud", "Cloud"),
            "ios": ("mobile", "iOS"),
            "android": ("mobile", "Android"),
            "swift": ("mobile", "Swift"),
            "flutter": ("mobile", "Flutter"),
            "postgresql": ("database", "PostgreSQL"),
            "mysql": ("database", "MySQL"),
            "redis": ("database", "Redis"),
            "mongodb": ("database", "MongoDB"),
        }
        text = ((article.get("title") or "") + " " + (article.get("ai_summary") or "")).lower()

        themes: list[str] = []
        technologies: list[str] = []
        domain = "other"
        keywords: list[str] = []

        for kw, (dom, theme) in KEYWORD_MAP.items():
            if kw in text:
                if theme not in themes:
                    themes.append(theme)
                if theme not in technologies:
                    technologies.append(theme)
                if domain == "other":
                    domain = dom
                if kw not in keywords:
                    keywords.append(kw)

        return {
            **article,
            "themes": themes[:5],
            "technologies": technologies[:5],
            "domain": domain,
            "keywords": keywords[:5],
        }

    def _empty_report(self, start_date: datetime, end_date: datetime) -> dict[str, Any]:
        return {
            "id": None,
            "period_start": start_date.isoformat(),
            "period_end": end_date.isoformat(),
            "article_count": 0,
            "executive_summary": "No articles found for this period.",
            "clusters": [],
            "trends": [],
            "missed_articles": [],
            "trend_data": [],
            "created_at": datetime.now(UTC).isoformat(),
        }

    async def _insert_pending(
        self, start_date: datetime, end_date: datetime, user_id: str | None = None
    ) -> str | None:
        """Insert a pending record before generation starts."""
        try:
            row: dict[str, Any] = {
                "period_start": start_date.isoformat(),
                "period_end": end_date.isoformat(),
                "article_count": 0,
                "clusters": "[]",
                "trends": "[]",
                "missed_articles": "[]",
                "trend_data": "[]",
                "status": "pending",
                "started_at": datetime.now(UTC).isoformat(),
            }
            if user_id:
                row["user_id"] = user_id
            response = self.supabase.client.table("weekly_insights").insert(row).execute()
            rows = response.data or []
            return rows[0].get("id") if rows else None
        except Exception as exc:
            logger.warning("Failed to insert pending record: %s", exc)
            return None

    async def _update_status(self, report_id: str, status: str) -> None:
        try:
            self.supabase.client.table("weekly_insights").update({"status": status}).eq(
                "id", report_id
            ).execute()
        except Exception as exc:
            logger.warning("Failed to update report status: %s", exc)

    async def _save_report(
        self, report: dict[str, Any], pending_id: str | None = None
    ) -> str | None:
        """Update the pending record with full data, or insert a new completed record."""
        row = {
            "period_start": report["period_start"],
            "period_end": report["period_end"],
            "article_count": report["article_count"],
            "executive_summary": report["executive_summary"],
            "clusters": json.dumps(report["clusters"]),
            "trends": json.dumps(report["trends"]),
            "missed_articles": json.dumps(report["missed_articles"]),
            "trend_data": json.dumps(report["trend_data"]),
            "status": "completed",
        }
        if report.get("user_id"):
            row["user_id"] = report["user_id"]
        try:
            if pending_id:
                response = (
                    self.supabase.client.table("weekly_insights")
                    .update(row)
                    .eq("id", pending_id)
                    .execute()
                )
                rows = response.data or []
                return rows[0].get("id") if rows else pending_id
            else:
                response = self.supabase.client.table("weekly_insights").insert(row).execute()
                rows = response.data or []
                return rows[0].get("id") if rows else None
        except Exception as exc:
            logger.error("Failed to save weekly insights report: %s", exc)
            raise
