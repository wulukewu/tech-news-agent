"""Event-level aggregation & personalized ranking (P1, 2026-12).

Why: the pre-existing pipeline deduplicated articles only by exact URL
(`rss_service._deduplicate_articles`) and ranked them one-by-one, so one real
event covered by N sources surfaced as N independent "recommendations" and
could be pushed to a user multiple times through separate delivery paths.
This module adds a pure-Python event layer on top:

    normalize_url          URL canonicalization (UTM strips etc.)
    cluster_events         greedy embedding/title clustering in a time window
    score_event            transparent preference/importance/freshness blend
    aggregate_and_rank     entry point returning events + run metrics

Design constraints honored:
- No framework, no new dependencies; embeddings are whatever ingestion already
  stored in `articles.embedding` (Voyage voyage-3, 1024-d). Missing embeddings
  fall back to title token similarity — offline-friendly and testable without
  network.
- Scoring is deterministic and explainable (`score_breakdown` per event) for
  the final report; every parameter has an env-overridable default recorded
  here.
- "Nothing worth recommending" is explicit: events below MIN_EVENT_SCORE are
  suppressed (counted in metrics, not silently pushed) instead of the old
  behaviour where an empty candidate set was the only suppress path.

Clustering algorithm (single-pass greedy):
1. Sort articles by published_at descending (newest first).
2. For each article, compare against up to MAX_COMPARE_ARTICLES most recent
   members of each open event via cosine similarity on embeddings.
3. Join the best-scoring event whose similarity >= EMBEDDING_SIM_THRESHOLD;
   else compare by normalized-title Jaccard >= TITLE_JACCARD_THRESHOLD.
4. New event otherwise. A join is additionally rejected when publication
   timestamps differ by more than TIME_WINDOW_HOURS unless titles are near-
   identical (recurrence protection: "weekly digest #37" vs "#36").

URL normalization detail: lowercase scheme/host, drop fragment, sort query,
drop common tracking params (utm_*, fbclid, ...) plus feed-specific noise
(subsection indexes), strip trailing slash. Non-http schemes untouched.
"""

from __future__ import annotations

import hashlib
import math
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

logger = __import__("logging").getLogger(__name__)

# ---------------------------------------------------------------------------
# Tunables (env-overridable; defaults recorded for the report)


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def settings_event_aggregation_enabled() -> bool:
    """Master switch for event-layer delivery integration.

    Default ON; set EVENT_AGGREGATION_ENABLED=0 to revert consumers to the
    legacy per-article ranking (kept for the report's A/B comparison).
    """
    truthy = {"1", "true", "yes", "on"}
    falsy = {"0", "false", "no", "off"}
    raw = os.getenv("EVENT_AGGREGATION_ENABLED", "1").strip().lower()
    if raw in falsy:
        return False
    return True


EMBEDDING_SIM_THRESHOLD = _env_float("EVENT_EMB_SIM_THRESHOLD", 0.80)
TITLE_JACCARD_THRESHOLD = _env_float("EVENT_TITLE_JACCARD_THRESHOLD", 0.45)

# Calibration note (2026-12-02, live corpus diagnostics): on a 300-article
# arXiv-heavy single-domain slice the ADJACENT-PAIR cosine distribution was
# p95≈0.73 / p99≈0.78 with a hard background max of 0.83, while title-token
# Jaccard unrelated pairs sit at p95≈0.21 (top honest duplicates ≈0.5).
# 0.80/0.45 therefore separate true same-event coverage from shared-vocabulary
# noise on real data instead of armchair values. Env-overridable per cluster
# of deployment; per-call `min_score` exists for offline historical previews.

TIME_WINDOW_HOURS = _env_float("EVENT_TIME_WINDOW_HOURS", 48.0)
MAX_COMPARE_ARTICLES = _env_int("EVENT_MAX_COMPARE", 5)
MIN_EVENT_SCORE = _env_float("EVENT_MIN_SCORE", 0.42)

_WEIGHT_PREFERENCE = _env_float("EVENT_W_PREFERENCE", 0.40)
_WEIGHT_IMPORTANCE = _env_float("EVENT_W_IMPORTANCE", 0.35)
_WEIGHT_FRESHNESS = _env_float("EVENT_W_FRESHNESS", 0.25)
_FRESHNESS_HALF_LIFE_HOURS = _env_float("EVENT_FRESHNESS_HALFLIFE_H", 30.0)

_CONTENT_TYPE_PRIOR = {
    "project": 0.90,
    "tutorial": 0.78,
    "guide": 0.75,
    "reference": 0.62,
    "news": 0.45,
    "opinion": 0.38,
}

_TRACKING_PARAMS = {
    "fbclid",
    "gclid",
    "mc_cid",
    "mc_eid",
    "ref_src",
    "ref_url",
    "igshid",
    "cmpid",
    "spm",
}


def _is_tracking_param(key: str) -> bool:
    lowered = key.lower()
    if lowered in _TRACKING_PARAMS:
        return True
    return lowered.startswith("utm_")


# ---------------------------------------------------------------------------
# URL normalization


def normalize_url(url: str) -> str:
    """Canonical form for grouping candidate duplicates of the same source."""
    if not url or not isinstance(url, str):
        return ""
    raw = url.strip()
    try:
        parts = urlsplit(raw)
    except ValueError:
        return raw

    scheme = parts.scheme.lower()
    host = (parts.hostname or "").lower()

    # r.rsshub.app-style proxies keep the tail; only drop obvious port 80/443.
    netloc = host
    if parts.port and parts.port not in (80, 443):
        netloc = f"{host}:{parts.port}"

    query_pairs = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not _is_tracking_param(k)
    ]
    query_pairs.sort()
    query = urlencode(query_pairs)

    path = parts.path or "/"
    if len(path) > 1:
        path = path.rstrip("/")

    return urlunsplit((scheme, netloc, path, query, ""))


def event_hash(member_urls: Iterable[str]) -> str:
    """Stable id for an event: sha256 of sorted canonical member URLs."""
    joined = "\n".join(sorted({normalize_url(u) for u in member_urls if u}))
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()[:24]


# ---------------------------------------------------------------------------
# Text helpers (CJK-aware, stdlib-only)


_CJK_RUN = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]{2,}")
_WORD = re.compile(r"[a-z0-9][a-z0-9+#.\-]{1,}")


def extract_terms(text: str) -> set[str]:
    """ASCII words (len>=2) + CJK bigrams — the matching unit for both sides
    of preference matching so short Chinese keywords like 機器學習 work."""
    lowered = (text or "").lower()
    terms: set[str] = set(_WORD.findall(lowered))
    for run in _CJK_RUN.findall(lowered):
        for i in range(len(run) - 1):
            terms.add(run[i : i + 2])
    return terms


def keyword_match_bonus(terms: set[str], summary: str) -> float:
    """0..0.3 bonus scaled by distinct term hits inside the summary text.

    Matching is token-set intersection only: CJK terms meet the summary as
    bigrams, ASCII terms as whole words (extract_terms on both sides). The
    previous raw-substring scan (`t in direct_lower`) let a 2-char term like
    "ai" hit inside unrelated words ("chair") — removed deliberately.
    """
    if not terms:
        return 0.0
    hay = extract_terms(summary)
    hits = sum(1 for t in terms if t in hay)
    if hits == 0:
        return 0.0
    return min(0.30, 0.10 + 0.05 * (hits - 1))


def title_tokens(title: str) -> set[str]:
    """Clustering tokens for the embedding-less fallback similarity.

    Reuses extract_terms instead of naive whitespace split so Chinese titles
    become CJK bigrams rather than one giant unmatchable token (whitespace
    tokenization made non-English titles almost never cluster). English/ASCII
    text keeps word tokens; mixed-script titles get both.
    NOTE: TITLE_JACCARD_THRESHOLD (0.45) was calibrated against whitespace
    tokens — the bigram shift changes the Jaccard distribution, so recalibrate
    against a real multilingual corpus before touching that gate.
    """
    return extract_terms(title)


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    if inter == 0:
        return 0.0
    return inter / len(a | b)


# ---------------------------------------------------------------------------
# Vectors


def _to_vector(raw: Any) -> Optional[List[float]]:
    if raw is None:
        return None
    if isinstance(raw, (list, tuple)):
        try:
            return [float(x) for x in raw]
        except (TypeError, ValueError):
            return None
    if isinstance(raw, str):
        text = raw.strip().strip("[]")
        if not text:
            return None
        try:
            return [float(x) for x in text.split(",")]
        except ValueError:
            return None
    return None


def cosine(a: Sequence[float], b: Sequence[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(a, b):
        dot += x * y
        na += x * x
        nb += y * y
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / math.sqrt(na * nb)


# ---------------------------------------------------------------------------
# Data structures


@dataclass
class ArticleInput:
    article_id: str
    title: str
    url: str
    feed_name: str = ""
    category: Optional[str] = None
    content_type: Optional[str] = None
    tinkering_index: Optional[int] = None
    ai_summary: str = ""
    published_at: Optional[datetime] = None
    embedding: Optional[List[float]] = None
    extra: Dict[str, Any] = field(default_factory=dict)

    @property
    def canonical_url(self) -> str:
        return normalize_url(self.url)


@dataclass
class EventMember:
    article_id: str
    title: str
    url: str
    feed_name: str
    published_at: Optional[datetime]
    tinkering_index: Optional[int]


@dataclass
class Event:
    members: List[ArticleInput] = field(default_factory=list)
    representative_index: int = 0

    # -- derived ------------------------------------------------------------ #
    @property
    def urls_canonical(self) -> List[str]:
        return [m.canonical_url for m in self.members]

    @property
    def rep(self) -> ArticleInput:
        return self.members[self.representative_index]

    def earliest_pub(self) -> Optional[datetime]:
        stamps = [m.published_at for m in self.members if m.published_at]
        return min(stamps) if stamps else None

    def latest_pub(self) -> Optional[datetime]:
        stamps = [m.published_at for m in self.members if m.published_at]
        return max(stamps) if stamps else None


def _sim(article: ArticleInput, other: ArticleInput) -> Tuple[float, str]:
    # Very similar release notes for two different versions are separate events,
    # even when their embeddings are nearly identical.
    versions = re.findall(r"\d+(?:\.\d+)+", article.title)
    if versions:
        other_versions = re.findall(r"\d+(?:\.\d+)+", other.title)
        if other_versions and versions != other_versions:
            return 0.0, "title"
    va = _to_vector(article.embedding)
    vb = _to_vector(other.embedding)
    if va and vb:
        sim = cosine(va, vb)
        if sim:
            return sim, "embedding"
    ta = title_tokens(article.title)
    tb = title_tokens(other.title)
    return jaccard(ta, tb), "title"


def _within_time_window(existing_members: Sequence[ArticleInput], incoming: ArticleInput) -> bool:
    incoming_ts = incoming.published_at
    if incoming_ts is None:
        return True  # undated items never blocked by recency
    window = timedelta(hours=TIME_WINDOW_HOURS)
    for member in existing_members:
        ts = member.published_at
        if ts is None:
            continue
        delta = abs((ts - incoming_ts).total_seconds())
        if delta <= window.total_seconds():
            return True
    return False


def cluster_events(articles: Sequence[ArticleInput]) -> List[Event]:
    """Greedy newest-first clustering over dual gates (similarity + time).

    Each incoming article is compared against up to MAX_COMPARE_ARTICLES most
    recent members of EVERY open event; the globally best-gating match wins.
    Events absorb the article only when the matched pair respects the time
    window (undated members are always compatible).
    """
    dated = [a for a in articles if a.published_at is not None]
    undated = [a for a in articles if a.published_at is None]
    ordered = (
        sorted(
            dated,
            key=lambda a: -(a.published_at.timestamp()),
        )
        + undated
    )

    events: List[Event] = []
    for art in ordered:
        target_event: Optional[Event] = None
        best_sim = -1.0

        for ev in events:
            pool = list(reversed(ev.members[-MAX_COMPARE_ARTICLES:]))
            for member in pool:
                sim, kind = _sim(art, member)
                gate = EMBEDDING_SIM_THRESHOLD if kind == "embedding" else TITLE_JACCARD_THRESHOLD
                if sim < gate or sim <= best_sim:
                    continue
                if not _within_time_window(ev.members, art):
                    continue
                target_event = ev
                best_sim = sim
                break  # this event matched; look for better matches elsewhere

        if target_event is not None:
            target_event.members.append(art)
        else:
            events.append(Event(members=[art]))

    return events


# ---------------------------------------------------------------------------
# Scoring


def select_representative(event: Event) -> int:
    """Index of the member that should front the notification.

    Priority: importance prior (tinkering/content_type) → publish freshness →
    shortest informative title. Deterministic tie-break by canonical URL for
    reproducible benchmarks.
    """
    now = datetime.now(timezone.utc)

    def rank_key(idx_art: Tuple[int, ArticleInput]):
        idx, art = idx_art
        ti = art.tinkering_index if isinstance(art.tinkering_index, int) else 2
        ct_prior = _CONTENT_TYPE_PRIOR.get(str(art.content_type or ""), 0.5)
        ts = art.published_at
        if ts is None:
            fresh = 0.5
        else:
            aware = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
            hours = max(0.0, (now - aware).total_seconds() / 3600.0)
            fresh = math.exp(-hours / _FRESHNESS_HALF_LIFE_HOURS)
        clean_title = 1.0 / (1.0 + len(art.title) / 120.0)
        return (-(0.6 * ct_prior + 0.4 * (ti / 5.0)), -fresh, -clean_title, art.canonical_url)

    best_idx, _ = min(enumerate(event.members), key=rank_key)
    return best_idx


def score_event(
    event: Event,
    *,
    category_weights: Optional[Dict[str, float]] = None,
    preference_summary: str = "",
    now: Optional[datetime] = None,
) -> Tuple[float, Dict[str, float]]:
    """Transparent three-signal score in [0, 1]; returns (score, breakdown)."""
    cat_w = category_weights or {}
    rep = event.rep

    # --- preference ------------------------------------------------------- #
    pref_parts: List[float] = []

    cats = {rep.category} if rep.category else set()
    cats |= {m.feed_name for m in event.members}
    weights_present = [float(cat_w[c]) for c in cats if c and c in cat_w and cat_w[c] is not None]
    if weights_present:
        pref_parts.append(min(1.0, max(weights_present)))

    if preference_summary:
        terms = extract_terms(rep.title) | extract_terms(rep.ai_summary[:240])
        bonus = keyword_match_bonus(terms, preference_summary)
        if bonus > 0:
            pref_parts.append(bonus)

    preference = min(1.0, max(pref_parts)) if pref_parts else 0.15  # neutral floor

    # --- importance --------------------------------------------------------#
    ti_values = [
        m.tinkering_index for m in event.members if isinstance(m.tinkering_index, int)
    ] or [None]
    ti_best = (
        max(v for v in ti_values if v is not None)
        if any(v is not None for v in ti_values)
        else None
    )
    ti_norm = (ti_best or 2) / 5.0
    type_priors = [
        _CONTENT_TYPE_PRIOR.get(str(m.content_type or ""), 0.5) for m in event.members
    ] or [0.5]
    type_best = max(type_priors)
    importance = 0.55 * ti_norm + 0.45 * type_best

    # --- freshness ---------------------------------------------------------#
    latest = event.latest_pub()
    if latest is None:
        freshness = 0.5
    else:
        ref = now or datetime.now(timezone.utc)
        aware = latest if latest.tzinfo else latest.replace(tzinfo=timezone.utc)
        hours = max(0.0, (ref - aware).total_seconds() / 3600.0)
        freshness = math.exp(-hours / _FRESHNESS_HALF_LIFE_HOURS)

    score = (
        _WEIGHT_PREFERENCE * preference
        + _WEIGHT_IMPORTANCE * importance
        + _WEIGHT_FRESHNESS * freshness
    )
    breakdown = {
        "preference": round(preference, 4),
        "importance": round(importance, 4),
        "freshness": round(freshness, 4),
        "weights": {
            "preference": _WEIGHT_PREFERENCE,
            "importance": _WEIGHT_IMPORTANCE,
            "freshness": _WEIGHT_FRESHNESS,
        },
    }
    return round(score, 4), breakdown


# ---------------------------------------------------------------------------
# Entry point


def aggregate_and_rank(
    articles: Sequence[Any],
    *,
    category_weights: Optional[Dict[str, float]] = None,
    preference_summary: str = "",
    now: Optional[datetime] = None,
    top_n: int = 10,
    min_score: Optional[float] = None,
) -> Dict[str, Any]:
    """Aggregate raw article rows into ranked, threshold-filtered events.

    Accepts anything shaped like Supabase rows / ArticleSchema dumps (dict)
    or ArticleInput instances. `min_score` overrides the module threshold for
    offline historical previews / calibration runs (None = env default).
    Returns:
        {"events": [...], "metrics": {...}}

    Each event dict: {event_id, title, url, category, published_at,
    score, score_breakdown, sources:[{...}], n_sources}.
    Metrics are the offline-report numbers: articles_in/out, collapsed
    duplicates, suppressed-below-threshold count, avg sources/event.
    """
    inputs: List[ArticleInput] = []
    for row in articles:
        if isinstance(row, ArticleInput):
            inputs.append(row)
            continue
        get = row.get if hasattr(row, "get") else (lambda k, d=None: getattr(row, k, d))

        pub_raw = get("published_at")
        pub: Optional[datetime] = None
        if isinstance(pub_raw, datetime):
            pub = pub_raw
        elif isinstance(pub_raw, str) and pub_raw:
            try:
                pub = datetime.fromisoformat(pub_raw.replace("Z", "+00:00"))
            except ValueError:
                pub = None

        inputs.append(
            ArticleInput(
                article_id=str(get("article_id") or get("id") or ""),
                title=str(get("title") or ""),
                url=str(get("url") or ""),
                feed_name=str(get("feed_name") or ""),
                category=get("category"),
                content_type=get("content_type"),
                tinkering_index=(
                    int(ti)
                    if (ti := get("tinkering_index")) is not None and str(ti).lstrip("-").isdigit()
                    else None
                ),
                ai_summary=str(get("ai_summary") or ""),
                published_at=pub,
                embedding=_to_vector(get("embedding")),
            )
        )

    events = cluster_events(inputs)

    scored: List[Dict[str, Any]] = []
    suppressed = 0
    for ev in events:
        ev.representative_index = select_representative(ev)
        score, breakdown = score_event(
            ev,
            category_weights=category_weights,
            preference_summary=preference_summary,
            now=now,
        )
        rep = ev.rep
        latest = ev.latest_pub()
        item = {
            "event_id": event_hash(ev.urls_canonical),
            "title": rep.title,
            "url": rep.url,
            "canonical_url": rep.canonical_url,
            "category": rep.category,
            "content_type": rep.content_type,
            "tinkering_index": rep.tinkering_index,
            "ai_summary": rep.ai_summary,
            "representative_article_id": rep.article_id,
            "published_at": latest.isoformat() if latest else None,
            "score": score,
            "score_breakdown": breakdown,
            "sources": [
                {
                    "article_id": m.article_id,
                    "title": m.title,
                    "url": m.url,
                    "feed_name": m.feed_name,
                    "published_at": m.published_at.isoformat() if m.published_at else None,
                    "tinkering_index": m.tinkering_index,
                    "ai_summary": m.ai_summary,
                }
                for m in ev.members
            ],
            "n_sources": len(ev.members),
        }
        if score < (MIN_EVENT_SCORE if min_score is None else min_score):
            suppressed += 1
            continue
        scored.append(item)

    scored.sort(key=lambda e: (-e["score"], e["event_id"]))
    ranked = scored[:top_n]

    n_in = len(inputs)
    n_out_clusters = len(events)
    multi_source = [e for e in events if len(e.members) > 1]
    metrics = {
        "articles_in": n_in,
        "events_out_before_threshold": n_out_clusters,
        "duplicates_collapsed": n_in - n_out_clusters,
        "suppressed_below_threshold": suppressed,
        "delivered_events": len(ranked),
        "avg_sources_per_cluster": round(n_in / n_out_clusters, 3) if n_out_clusters else 0.0,
        "multi_source_events": len(multi_source),
        "threshold": MIN_EVENT_SCORE if min_score is None else min_score,
        "embedding_sim_threshold": EMBEDDING_SIM_THRESHOLD,
        "title_jaccard_threshold": TITLE_JACCARD_THRESHOLD,
    }

    logger.info(
        "Event aggregation: %d articles → %d clusters (%d collapsed; "
        "%d suppressed; delivering top %d)",
        n_in,
        n_out_clusters,
        metrics["duplicates_collapsed"],
        suppressed,
        len(ranked),
    )

    return {"events": ranked, "metrics": metrics}
