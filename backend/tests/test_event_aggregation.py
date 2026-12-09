"""Tests for event-level aggregation & ranking (P1, 2026-12).

Focus:
1. URL normalization collapses tracker variants to one canonical form.
2. Clustering invariants: singletons map 1:1; every article lands in exactly
   one cluster (property test); embedding-duplicates merge; cross-month
   recurrences do NOT merge unless titles are near-identical.
3. Scoring is deterministic, bounded and explainable; threshold suppression
   counts instead of silently dropping ("nothing worth recommending" case).
4. Representative selection prefers the more informative member.

All offline; embeddings given as plain lists.
"""

import math
from datetime import UTC, datetime, timedelta

import pytest

from app.services.event_aggregation import (
    ArticleInput,
    Event,
    aggregate_and_rank,
    cluster_events,
    extract_terms,
    keyword_match_bonus,
    normalize_url,
    score_event,
)


def _axis_vec(k: int, dim: int = 16, noise: float = 1e-3) -> list[float]:
    """Near-orthogonal unit vector along axis k — reliable 'different topic'
    fixtures that avoid coincidental sin-basis correlations."""
    v = [noise * ((k + j) % 7 - 3) / 10.0 for j in range(dim)]
    v[k % dim] += 1.0
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


def art(
    idx,
    title,
    url,
    published=None,
    emb=None,
    ti=3,
    ctype="news",
    feed="Feed",
    category="AI",
    summary="",
):
    return ArticleInput(
        article_id=f"a{idx}",
        title=title,
        url=url,
        feed_name=feed,
        category=category,
        content_type=ctype,
        tinkering_index=ti,
        ai_summary=summary or f"{title} 的技術分析",
        published_at=published,
        embedding=emb,
    )


# --------------------------------------------------------------------------- #
# 1. URL normalization


class TestNormalizeUrl:
    def test_strips_utm_and_fragment(self):
        a = "https://Example.com/blog/post?utm_source=x&utm_medium=rss&id=7#top"
        b = "https://example.com/blog/post?id=7"
        assert normalize_url(a) == normalize_url(b)

    def test_trailing_slash_insensitive(self):
        assert normalize_url("https://e.com/a/b/") == normalize_url("https://e.com/a/b")

    @pytest.mark.parametrize(
        "u1,u2,same",
        [
            ("https://e.com/p?b=2&a=1", "https://e.com/p?a=1&b=2", True),
            # default ports (80/443) are treated as redundant regardless of scheme
            ("http://E.com:443/p", "http://e.com/p", True),
            ("https://e.com/p?fbclid=x", "https://e.com/p", True),
        ],
    )
    def test_param_equivalence_table(self, u1, u2, same):
        got_same = normalize_url(u1) == normalize_url(u2)
        assert got_same is same

    def test_garbage_returns_verbatim_without_crash(self):
        weird = "not a url at all"
        assert normalize_url(weird)  # still produces something stable
        assert normalize_url("") == ""


# --------------------------------------------------------------------------- #
# 2. Clustering


def _vec(seed: float, dim: int = 8) -> list[float]:
    v = [math.sin(seed + i / dim) for i in range(dim)]
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v]


class TestClusterEvents:
    def test_identical_articles_with_embeddings_merge(self):
        t0 = datetime.now(UTC)
        e = _vec(42.0)
        arts = [
            art(1, "Rust async runtime deep dive", "https://a.example/rust", t0, e[:]),
            art(
                2,
                "Deep dive into rust runtimes",
                "https://b.example/post",
                t0 + timedelta(hours=3),
                e[:],
            ),
            art(
                3,
                "Another take on async rust runtimes",
                "https://c.example/x",
                t0 - timedelta(hours=5),
                e[:],
            ),
        ]
        events = cluster_events(arts)
        assert len(events) == 1
        assert len(events[0].members) == 3

    def test_distinct_topics_do_not_merge(self):
        t0 = datetime.now(UTC)
        arts = [
            art(1, "Postgres index tuning guide", "https://db.example/pg", t0, _axis_vec(0)),
            art(2, "CSS container queries explained", "https://css.example/q", t0, _axis_vec(5)),
            art(3, "Kubernetes networking deep dive", "https://k8s.example/net", t0, _axis_vec(10)),
        ]
        assert len(cluster_events(arts)) == 3

    def test_recurrence_far_apart_in_time_does_not_merge_by_default(self):
        now = datetime.now(UTC)
        e = _vec(7.0)
        arts = [
            art(1, "Weekly digest #37", "https://w.example/37", now, e[:]),
            art(2, "Weekly digest #36", "https://w.example/36", now - timedelta(days=20), e[:]),
        ]
        events = cluster_events(arts)
        assert len(events) == 2

    def test_property_every_article_in_exactly_one_cluster(self):
        from hypothesis import HealthCheck, given, settings
        from hypothesis import strategies as st

        times = st.datetimes(
            min_value=datetime(2026, 1, 1, tzinfo=UTC),
            max_value=datetime(2026, 2, 1, tzinfo=UTC),
        )

        @settings(max_examples=40, deadline=None, suppress_health_check=[HealthCheck.too_slow])
        @given(
            st.lists(
                st.tuples(st.integers(min_value=0, max_value=10), times),
                max_size=14,
            )
        )
        def run(pairs):
            seen_seeds = set()
            arts = []
            for k, (seed, ts) in enumerate(pairs):
                if seed in seen_seeds:
                    continue
                seen_seeds.add(seed)
                emb = _vec(float(seed) * 13.3) if seed % 4 else None
                arts.append(
                    art(k, f"topic {seed} note {k}", f"https://ex.example/{k}/{seed}", ts, emb)
                )
            events = cluster_events(arts)
            flat = [m.article_id for ev in events for m in ev.members]
            assert sorted(flat) == sorted(a.article_id for a in arts)
            assert len({id(ev) for ev in events}) == len(events)

        run()

    def test_undated_articles_still_cluster_or_remain_singleton(self):
        e = _vec(3.0)
        arts = [
            art(1, "No date piece A", "https://n.example/a", None, e[:]),
            art(2, "No date piece B same topic", "https://n.example/b", None, e[:]),
        ]
        events = cluster_events(arts)
        total_members = sum(len(ev.members) for ev in events)
        assert total_members == 2  # both accounted for


# --------------------------------------------------------------------------- #
# 3. Scoring


class TestScoring:
    def test_bounded_and_deterministic(self):
        t0 = datetime.now(UTC)
        e = Event(
            members=[
                art(1, "Guide: build an agent loop", "https://g.example/1", t0, ti=4, ctype="guide")
            ]
        )
        s1, b1 = score_event(
            e, category_weights={"AI": 0.8}, preference_summary="hot for AI agents"
        )
        s2, _ = score_event(e, category_weights={"AI": 0.8}, preference_summary="hot for AI agents")
        assert s1 == s2
        assert 0.0 <= s1 <= 1.0
        assert set(b1["weights"]) == {"preference", "importance", "freshness"}

    def test_fresh_beats_old_for_equal_content(self):
        now = datetime.now(UTC)
        cat_w = {"AI": 0.9}
        fresh = Event(
            members=[
                art(
                    1, "Agent framework released", "https://x.example/f", now, ti=4, ctype="project"
                )
            ]
        )
        old = Event(
            members=[
                art(
                    2,
                    "Agent framework released",
                    "https://x.example/f-old",
                    now - timedelta(days=14),
                    ti=4,
                    ctype="project",
                )
            ]
        )
        sf, _ = score_event(fresh, category_weights=cat_w, now=now)
        so, _ = score_event(old, category_weights=cat_w, now=now)
        assert sf > so

    def test_cjk_short_keyword_hits_via_bigrams(self):
        terms = extract_terms("我對機器學習與 LLM 部署特別有興趣")
        assert "機器" in terms and "器學" in terms
        bonus = keyword_match_bonus({"機器", "模型"}, "這篇文章介紹機器學習的模型壓縮方法")
        assert bonus > 0

    def test_no_preference_signal_uses_neutral_floor(self):
        t0 = datetime.now(UTC)
        e = Event(members=[art(1, "Mysterious thing", "https://q.example/1", t0)])
        s, b = score_event(e, category_weights={}, preference_summary="")
        assert b["preference"] == pytest.approx(0.15)
        assert s >= 0


# --------------------------------------------------------------------------- #
# 4. Representative + end-to-end entry point


class TestAggregateAndRank:
    def test_suppression_counts_instead_of_silently_dropping(self):
        now = datetime.now(UTC)
        rows = [
            {
                "id": "1",
                "title": "old low-value chatter",
                "url": "https://l.example/1",
                "published_at": (now - timedelta(days=30)).isoformat(),
                "tinkering_index": 1,
                "content_type": "opinion",
                "embedding": _vec(200.0),
                "ai_summary": "",
                "feed_name": "LowSignal",
            }
        ]
        out = aggregate_and_rank(rows, category_weights={}, preference_summary="", now=now)
        assert out["metrics"]["articles_in"] == 1
        # whatever the score outcome, metrics must expose suppression honestly
        m = out["metrics"]
        assert (
            m["delivered_events"] + m["suppressed_below_threshold"]
            == m["events_out_before_threshold"]
        )

    def test_multi_source_event_fronted_by_best_member_and_keeps_sources(self):
        now = datetime.now(UTC)
        emb = _vec(11.0)
        rows = [
            {
                "id": "r2",
                "title": "Acme launches open model",
                "url": "https://blogb.example/acme?utm_source=rss",
                "published_at": (now - timedelta(hours=2)).isoformat(),
                "tinkering_index": 4,
                "content_type": "news",
                "embedding": emb,
                "ai_summary": "the launch details",
                "feed_name": "BlogB",
            },
            {
                "id": "r1",
                "title": "Hands-on with Acme's new open model",
                "url": "https://bloga.example/acme-hands-on/",
                "published_at": (now - timedelta(hours=6)).isoformat(),
                "tinkering_index": 5,
                "content_type": "tutorial",
                "embedding": emb,
                "ai_summary": "hands on walkthrough",
                "feed_name": "BlogA",
            },
            {
                "id": "other",
                "title": "Unrelated CSS tips",
                "url": "https://c.example/css",
                "published_at": (now - timedelta(hours=1)).isoformat(),
                "tinkering_index": 2,
                "content_type": "reference",
                "embedding": _axis_vec(9),
                "ai_summary": "",
                "feed_name": "C",
            },
        ]

        out = aggregate_and_rank(
            rows,
            category_weights={"AI": 1.0},
            preference_summary="關注 open source model",
            now=now,
        )
        evs = out["events"]
        acme = next(e for e in evs if "Acme" in e["title"])
        assert acme["n_sources"] == 2
        # best member fronts it (ti=5 tutorial beats ti=4 news)
        assert acme["tinkering_index"] == 5
        urls = {s["url"].split("?")[0].rstrip("/") for s in acme["sources"]}
        assert len(urls) == 2  # original sources preserved, not collapsed away
        assert acme["event_id"]

        m = out["metrics"]
        assert m["articles_in"] == 3
        assert m["multi_source_events"] >= 1

    def test_top_n_cap_respected(self):
        now = datetime.now(UTC)
        rows = []
        for k in range(12):
            rows.append(
                {
                    "id": str(k),
                    "title": f"Completely different subject #{k}: {'rust docker pg css css perf'.split()[k % 6]} study",
                    "url": f"https://d.example/{k}",
                    "published_at": (now - timedelta(minutes=k)).isoformat(),
                    "tinkering_index": 3,
                    "content_type": "guide",
                    "embedding": _axis_vec(k * 1),
                    "ai_summary": "",
                    "feed_name": "D",
                }
            )
        out = aggregate_and_rank(rows, top_n=5, min_score=0.0, now=now)
        assert len(out["events"]) == 5


# --------------------------------------------------------------------------- #
# 5. CJK title fallback clustering + keyword-match regressions


class TestCjkTitleClustering:
    def test_chinese_headlines_cluster_without_embeddings(self):
        """Same story covered by two Chinese outlets, no embeddings: whitespace
        tokenization made these nearly unmatchable (one giant token per
        sentence); CJK bigrams restore a workable Jaccard signal."""
        t0 = datetime.now(UTC)
        arts = [
            art(
                1,
                "OpenAI 發表新一代推理模型 gpt-5 效能震撼業界",
                "https://tw.example/openai-gpt",
                t0,
                emb=None,
                feed="科技報導",
            ),
            art(
                2,
                "OpenAI 發表新一代推理模型 gpt-5 引發熱議",
                "https://cn.example/gpt-launch",
                t0 + timedelta(hours=3),
                emb=None,
                feed="對岸科技",
            ),
            art(
                3,
                "週末登山安全注意事項彙整",
                "https://tw.example/hiking",
                t0,
                emb=None,
                feed="生活版",
            ),
        ]
        tokens_a = extract_terms(arts[0].title)
        tokens_b = extract_terms(arts[1].title)
        from app.services.event_aggregation import jaccard, title_tokens

        assert title_tokens(arts[0].title) == tokens_a  # single tokenizer
        sim = jaccard(tokens_a, tokens_b)
        assert sim >= 0.45, f"expected bigram Jaccard >= threshold, got {sim:.2f}"

        events = cluster_events(arts)
        assert len(events) == 2
        merged = next(e for e in events if len(e.members) == 2)
        assert {m.article_id for m in merged.members} == {"a1", "a2"}
        hiking = next(e for e in events if len(e.members) == 1)
        assert hiking.members[0].article_id == "a3"

    def test_english_titles_still_word_tokenized(self):
        # ASCII behavior unchanged by the bigram upgrade: distinct words only.
        toks = extract_terms("Rust async runtime deep dive")
        assert "rust" in toks and "async" in toks


class TestKeywordMatchBonusSubstringRegression:
    def test_two_letter_term_no_longer_hits_inside_other_words(self):
        """'ai' inside 'chairs' must NOT count as a preference hit."""
        assert keyword_match_bonus({"ai"}, "Comfortable chairs for reading") == 0.0

    def test_ascii_word_hit_still_scores(self):
        bonus = keyword_match_bonus({"ai"}, "The AI chip market heats up")
        assert bonus > 0

    def test_cjk_bigram_hit_still_scores(self):
        bonus = keyword_match_bonus({"機器", "學習"}, "介紹機器學習的基礎概念")
        assert bonus > 0

    def test_empty_terms_still_zero(self):
        assert keyword_match_bonus(set(), "anything") == 0.0
