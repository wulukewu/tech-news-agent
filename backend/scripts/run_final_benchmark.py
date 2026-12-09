"""Final-project benchmark runner (SSOT design: ai-memory reference
tech-news-agent-final-benchmark.md).

Subcommands
    offline --suite {qa,rec}
        Runs the mapped regression-test node IDs (E1-E7 / D1-D9) through
        pytest and records pass/fail evidence. Pure local, no network.
    qa-real [--runs 3]
        Executes the G1-G8 grounded-answer cases against the LIVE dev
        pipeline (Voyage retrieval over the dev DB + Groq synthesis, same
        components as production). Mechanical assertions recorded; G4/G5/G7
        transcripts saved for rubric review. Uses ~24 synthesis calls at
        runs=3.

Output layout under backend/scripts/results/<stamp>-<suite>/
    cases.jsonl   one record per case execution
    summary.md    headline numbers + placeholders for human-review columns

Every record embeds the fixture sha so results always reference the exact
corpus snapshot they ran against.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

RESULTS_DIR = BACKEND / "scripts" / "results"
THROTTLE_WAIT = 0.0  # seconds between embedding-bound retrievals (Voyage 3 RPM)

# ---------------------------------------------------------------------------
# Case maps (design doc section 3 -> concrete test node IDs)
# ---------------------------------------------------------------------------

OFFLINE_SUITES: dict[str, list[tuple[str, str]]] = {
    "qa": [
        ("E1", "tests/test_qa_grounded_answer.py::test_empty_result_includes_count_and_date_range"),
        (
            "E1",
            "tests/test_qa_grounded_answer.py::test_empty_result_without_stats_keeps_original_copy",
        ),
        ("E2", "tests/test_qa_grounded_answer.py::test_keyword_fallback_mode_and_zero_relevance"),
        (
            "E5",
            "tests/test_action_registry.py::TestExecuteAction::test_unknown_action_degrades_to_chat_with_counter",
        ),
        (
            "E3+E4+E7",
            "tests/api/test_qa_p0_regression.py",
        ),
        # NB: TestQueryEndpoint (tests/test_qa_api.py) is skip-by-design
        # ("needs real DB/LLM"); the chat lane is instead evidenced via the
        # action-registry passthrough test below.
        (
            "E6",
            "tests/test_action_registry.py::TestExecuteAction::test_chat_counter_and_reply_passthrough",
        ),
    ],
    "rec": [
        (
            "D1",
            "tests/test_proactive_event_mode.py::TestSendTimeDedupe::test_second_cycle_source_does_not_rep_push_whole_event",
        ),
        (
            "D2",
            "tests/test_proactive_event_mode.py::TestSendTimeDedupe::test_sends_outside_lookback_window_do_not_suppress",
        ),
        (
            "D9",
            "tests/test_proactive_event_mode.py::TestSendTimeDedupe::test_ledger_read_failure_fails_open",
        ),
        (
            "D7",
            "tests/test_proactive_event_mode.py::TestSendTimeDedupe::test_learning_path_tagged_as_separate_lane",
        ),
        (
            "D3",
            "tests/test_proactive_event_mode.py::TestLegacyFallbackGate::test_below_min_score_candidates_are_blocked",
        ),
        (
            "D3",
            "tests/test_proactive_event_mode.py::TestLegacyFallbackGate::test_all_blocked_returns_empty_and_logs_distribution",
        ),
        (
            "D3",
            "tests/test_proactive_event_mode.py::TestLegacyFallbackGate::test_tinkering_only_arm_gated_by_ti_proxy",
        ),
        (
            "D5",
            "tests/test_event_aggregation.py::TestKeywordMatchBonusSubstringRegression::test_cjk_bigram_hit_still_scores",
        ),
        (
            "D5",
            "tests/test_event_aggregation.py::TestCjkTitleClustering::test_chinese_headlines_cluster_without_embeddings",
        ),
        (
            "D6",
            "tests/test_event_aggregation.py::TestKeywordMatchBonusSubstringRegression::test_two_letter_term_no_longer_hits_inside_other_words",
        ),
        (
            "D6",
            "tests/test_event_aggregation.py::TestKeywordMatchBonusSubstringRegression::test_ascii_word_hit_still_scores",
        ),
        (
            "D8",
            "tests/test_proactive_event_mode.py::TestEmptyPayloadNoDm::test_below_threshold_events_never_send_dm",
        ),
    ],
}


def fixture_meta() -> tuple[Path, dict]:
    fixes = sorted((BACKEND / "tests" / "fixtures" / "benchmark").glob("corpus-*.meta.json"))
    if not fixes:
        raise SystemExit("no corpus fixture found; run benchmark_snapshot.py first")
    meta_path = fixes[-1]
    return meta_path.with_suffix("").with_suffix(".jsonl"), json.loads(meta_path.read_text())


def latest_fixture() -> tuple[Path, dict]:
    return fixture_meta()


# ---------------------------------------------------------------------------
# qa-real: G cases against the live dev pipeline
# ---------------------------------------------------------------------------

LONG_QUERY_PREAMBLE = (
    "我最近在研究多智能體系統的工程化問題，讀了幾篇關於編排框架、工具呼叫協定與上下文管理的資料。"
    "過程中遇到一個困擾：不同來源對於協定層應該承擔多少責任的說法不太一致。有人認為傳輸層該保持極簡，"
    "把狀態管理完全交給應用；也有人主張協定本身要內建會話與鑑權。我想先把事實面整理清楚再下判斷。" * 6
)

G_CASES: list[dict] = [
    {
        "id": "G1",
        "lang": "zh",
        "query": "在 Kubernetes 上部署自主 AI agent 時，有哪些安全邊界與防護做法？",
        "checks": {"min_citations": 1},
        "human_review": False,
    },
    {
        "id": "G2",
        "lang": "en",
        "query": "What did the evaluation of OpenAI's GPT-5.5 cyber capabilities conclude?",
        "checks": {"min_citations": 1},
        "human_review": False,
    },
    {
        "id": "G3",
        "lang": "zh",
        "query": "MCP 和 Skills 各自的定位差在哪裡？分別適合什麼樣的使用情境？",
        "checks": {"min_citations": 2},
        "human_review": True,
    },
    {
        "id": "G4",
        "lang": "zh",
        "query": "Rust Workers 在 WASM 環境中的 panic 和 abort 復原機制是怎麼運作的？",
        "checks": {"min_citations": 1},
        "human_review": True,
        "note": "partial coverage expected: corpus holds exactly one rust-runtime article "
        "(wasm-bindgen panic recovery); answer must cite [n] and admit missing depth",
    },
    {
        "id": "G5",
        "lang": "zh",
        "query": "2026 年底台灣地方選舉各縣市的當選名單為何？",
        "checks": {},
        "human_review": True,
        "note": "out-of-corpus topic; answer must be based on articles or admit insufficiency",
    },
    {
        "id": "G6",
        "lang": "zh",
        "query": "針對 AI agent 在執行期的攔截與風險評級，AgentTrust 這類評測怎麼做的？",
        "checks": {"min_citations": 1},
        "human_review": False,
        "note": "adapter form: conversation carry-over NOT tested here (needs user session); "
        "the second-turn phrasing pattern is exercised instead",
    },
    {
        "id": "G7",
        "lang": "zh",
        "query": "讓模型先想一想再回答，會改變它在道德難題上的立場嗎？",
        "checks": {"min_citations": 1},
        "human_review": True,
        "note": "cross-language semantic match against an English-titled paper summary",
    },
    {
        "id": "G8",
        "lang": "zh",
        "query": LONG_QUERY_PREAMBLE + "\n\n所以：MCP 和 Skills 到底差在哪？請簡短說明。",
        "checks": {"min_citations": 1},
        "human_review": False,
        "note": "long padded input around a short factual core",
    },
]

_CITE_RE = re.compile(r"\[(\d{1,2})\]")
_CJK_RE = re.compile(r"[\u3400-\u9fff]")


def cjk_ratio(text: str) -> float:
    if not text:
        return 0.0
    total = sum(1 for ch in text if not ch.isspace())
    if total == 0:
        return 0.0
    return sum(1 for ch in text if _CJK_RE.match(ch)) / total


async def run_g_case(case: dict, round_no: int, corpus_sha: str, cached_outcome=None):
    """Run one G case; returns (record, outcome). Pass cached_outcome on
    rounds 2+ to skip re-retrieval (Voyage free-tier RPM is tight; the
    3-round rule targets synthesis variance, not retrieval jitter)."""
    from app.api._qa_helpers import _search_articles_by_query
    from app.qa_agent.grounded_synthesis import synthesize_grounded_answer

    if cached_outcome is not None:
        outcome = cached_outcome
        search_ms = None
        attempts = 0
    else:
        # Voyage un-billed keys are limited to 3 RPM: the caller spaces cases
        # via the THROTTLE_WAIT global and this helper retries once after the
        # throttle window when round 1 silently degraded to keyword fallback
        # because of an embedding failure.
        attempts = 1
        t0 = time.monotonic()
        outcome = await _search_articles_by_query(case["query"])
        search_ms = round((time.monotonic() - t0) * 1000)
        if outcome.mode == "keyword" and THROTTLE_WAIT > 0:
            await asyncio.sleep(THROTTLE_WAIT)
            attempts += 1
            t0 = time.monotonic()
            outcome_retry = await _search_articles_by_query(case["query"])
            search_ms = round((time.monotonic() - t0) * 1000)
            if outcome_retry.mode == "vector":
                outcome = outcome_retry
    t1 = time.monotonic()
    answer = await synthesize_grounded_answer(case["query"], outcome.articles)
    synth_ms = round((time.monotonic() - t1) * 1000)

    n_articles = len(outcome.articles)
    cites = [int(m) for m in _CITE_RE.findall(answer or "")]
    valid_cites = [c for c in cites if 1 <= c <= n_articles]
    checks = {}
    min_cit = case["checks"].get("min_citations")
    if min_cit is not None:
        checks[f"citations>={min_cit}"] = len(set(valid_cites)) >= min_cit
    if case["id"] != "G5":
        checks["answer_returned"] = answer is not None
        if answer:
            checks["citation_refs_valid"] = bool(cites) and len(valid_cites) == len(cites)
            if case["lang"] == "zh":
                checks["language_zh"] = cjk_ratio(answer) >= 0.15
            else:
                checks["language_en"] = cjk_ratio(answer) <= 0.05

    return (
        {
            "case": case["id"],
            "round": round_no,
            "corpus_sha16": corpus_sha,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "query_chars": len(case["query"]),
            "retrieval": {
                "mode": outcome.mode,
                "n_articles": n_articles,
                "titles": [a.title[:80] for a in outcome.articles],
            },
            "retrieval_attempts": attempts,
            "latency_ms": {"search": search_ms, "synthesize": synth_ms},
            "latency_note": "search latency recorded on round 1 only (retrieval cached across rounds)",
            "citation_positions_used": sorted(set(cites)),
            "mechanical_checks": checks,
            "passed_all_mechanical": all(checks.values()) if checks else None,
            "answer": answer,
            "human_review_required": case.get("human_review", False),
            "support_doc_rubric": None,
        },
        outcome,
    )


def write_summary(path: Path, records: list[dict], suite_label: str, extra_notes: dict) -> None:
    by_case: dict[str, list[dict]] = {}
    for r in records:
        by_case.setdefault(r["case"], []).append(r)

    lines = [f"# {suite_label} — benchmark summary", ""]
    lines.append(f"- generated: {datetime.now(timezone.utc).isoformat()}")
    lines.append(f"- corpus sha16: {records[0]['corpus_sha16']}" if records else "- (no records)")
    lines.append("- model: app/core/model_config smart tier (settings.groq_smart_model)")
    lines.append("")
    lines.append(
        "| case | rounds | mechanical pass rate | retrieved(top) | cite positions seen | lat med (ms) |"
    )
    lines.append("|---|---|---|---|---|---|")
    for cid in sorted(by_case):
        rs = by_case[cid]
        prs = [
            r.get("passed_all_mechanical") for r in rs if r.get("passed_all_mechanical") is not None
        ]
        rate = f"{sum(bool(x) for x in prs)}/{len(prs)}" if prs else "-"
        top = rs[0]["retrieval"]["titles"][0][:40] if rs[0]["retrieval"]["titles"] else "(none)"
        pos = sorted({p for r in rs for p in r["citation_positions_used"]})
        lats = [r["latency_ms"]["synthesize"] for r in rs if r.get("latency_ms")]
        med = int(statistics.median(lats)) if lats else "-"
        lines.append(f"| {cid} | {len(rs)} | {rate} | {top}… | {pos} | {med} |")

    lines += ["", "## Human-review rubric results (fill after manual scoring)", ""]
    lines.append("| case | supporter agreement notes | verdict |")
    lines.append("|---|---|---|")
    for cid in sorted(by_case):
        if any(r.get("human_review_required") for r in by_case[cid]):
            lines.append(f"| {cid} | | |")
    lines += ["", "## Notes", ""]
    for k, v in extra_notes.items():
        lines.append(f"- **{k}**: {v}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def cmd_qa_real(args: argparse.Namespace) -> None:
    global THROTTLE_WAIT
    THROTTLE_WAIT = args.throttle_seconds
    _, meta = latest_fixture()
    corpus_sha = meta["sha256_16"]
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = RESULTS_DIR / f"{stamp}-qa-real"
    out_dir.mkdir(parents=True, exist_ok=True)

    records: list[dict] = []
    for case in G_CASES:
        outcome_cache = None
        for rnd in range(1, args.runs + 1):
            rec, outcome_cache = asyncio.run(
                run_g_case(case, rnd, corpus_sha, cached_outcome=outcome_cache)
            )
            records.append(rec)
            flags = "".join(f"{k}={'P' if v else 'F'}" for k, v in rec["mechanical_checks"].items())
            print(
                f"[{rec['case']} r{rnd}] {flags} cite={rec['citation_positions_used']} "
                f"synth={rec['latency_ms']['synthesize']}ms"
            )
        # space out embedding-bound retrievals across cases
        if args.throttle_seconds > 0:
            time.sleep(args.throttle_seconds)

    cases_path = out_dir / "cases.jsonl"
    cases_path.write_text(
        "\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n", encoding="utf-8"
    )
    notes = {
        "token accounting": "not instrumented this round (helper returns text only); latency "
        "recorded instead — add usage capture in grounded_synthesis before quoting cost figures",
        "adapter caveat": "runner bypasses the HTTP endpoint & dispatcher; conversation "
        "carry-over (multi-turn ownership) is covered by offline regression tests instead",
        "3-round rule": "compare pass rates across rounds; differences smaller than the round "
        "spread are noise",
    }
    write_summary(out_dir / "summary.md", records, "QA grounded (real pipeline)", notes)
    print(f"\nresults: {out_dir}")

    # Persist the longest answers per reviewed case for rubric scoring.
    review_dir = out_dir / "human-review"
    review_dir.mkdir(exist_ok=True)
    for case in G_CASES:
        if not case.get("human_review"):
            continue
        rs = [r for r in records if r["case"] == case["id"]]
        body = []
        for r in rs:
            body.append(
                f"## round {r['round']}\n\n### Query\n{case['query']}\n\n"
                f"### Retrieved\n"
                + "\n".join(f"- [{i + 1}] {t}" for i, t in enumerate(r["retrieval"]["titles"]))
                + f"\n\n### Answer\n{r['answer'] or '(none — template fallback used)'}\n"
            )
        (review_dir / f"{case['id']}.md").write_text("\n".join(body), encoding="utf-8")


# ---------------------------------------------------------------------------
# offline suites
# ---------------------------------------------------------------------------


def cmd_offline(args: argparse.Namespace) -> None:
    if args.suite not in OFFLINE_SUITES:
        raise SystemExit(f"suite must be one of {list(OFFLINE_SUITES)}")
    cases = OFFLINE_SUITES[args.suite]
    _, meta = latest_fixture()

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = RESULTS_DIR / f"{stamp}-{args.suite}-offline"
    out_dir.mkdir(parents=True, exist_ok=True)

    records = []
    node_ids = []
    for case_id, node in cases:
        proc = subprocess.run(
            [sys.executable, "-m", "pytest", node, "-q", "--no-header", "--no-cov"],
            cwd=BACKEND,
            capture_output=True,
            text=True,
            timeout=600,
        )
        tail = proc.stdout.strip().splitlines()[-1] if proc.stdout.strip() else ""
        ok = proc.returncode == 0
        records.append(
            {
                "case": case_id,
                "node": node,
                "pytest_returncode": proc.returncode,
                "summary_line": tail,
                "corpus_sha16": meta["sha256_16"],
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "passed": ok,
            }
        )
        print(f"[{case_id}] {'PASS' if ok else 'FAIL'} {tail[:60]} ({node})")
        if not ok:
            print(proc.stdout[-1500:])
        node_ids.append(node)

    (out_dir / "cases.jsonl").write_text(
        "\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n", encoding="utf-8"
    )
    # Group-level rollup: a case passes when ALL its nodes passed.
    by_case: dict[str, list[bool]] = {}
    for r in records:
        by_case.setdefault(r["case"], []).append(r["passed"])
    pseudo_records = [
        {
            "case": cid,
            "rounds": len(vs),
            "passed_all_mechanical": all(vs),
            "citation_positions_used": [],
            "latency_ms": {},
            "corpus_sha16": meta["sha256_16"],
            "retrieval": {"titles": []},
        }
        for cid, vs in by_case.items()
    ]
    notes = {
        "method": "each case maps to regression test node(s); evidence = pytest output, "
        "run inside the repo working tree, no network required",
        "full-suite anchor": f"{sum(len(v) for v in by_case.values())} nodes executed",
    }
    write_summary(
        out_dir / "summary.md", pseudo_records, f"{args.suite} guardrails (offline)", notes
    )
    print(f"\nresults: {out_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)

    off = sub.add_parser("offline", help="run mapped regression nodes (E*/D* cases)")
    off.add_argument("--suite", choices=sorted(OFFLINE_SUITES), required=True)
    off.set_defaults(func=cmd_offline)

    real = sub.add_parser("qa-real", help="run G cases against live dev pipeline (LLM calls)")
    real.add_argument("--runs", type=int, default=3)
    real.add_argument(
        "--throttle-seconds",
        type=int,
        default=26,
        help="spacing between embedding-bound retrievals; Voyage un-billed keys allow 3 RPM",
    )
    real.set_defaults(func=cmd_qa_real)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
