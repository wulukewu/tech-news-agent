# Python Final Project 2026-12: P0 Recovery and P1 Improvements

> Technical decisions, evidence and outcomes for the 115-1 final project cycle.
> Baseline commit: `26cafb5` (origin/main as of 2026-12-02).
> Principle: Minimum Effective Harness — smallest change that restores and
> demonstrably improves the system; no new frameworks.

Status legend: [x] done with evidence / [ ] planned

## 1. Failure forensics: why the live system went stale after August

Symptom observed on 2026-12-02:
- Render backend `/health` = ok, scheduler running (`/api/debug/scheduler/status`
  reported 10 healthy jobs), yet the newest article in production was from
  **2026-08-17**.

Root cause chain (verified):
1. The Groq account's model catalog no longer contains the llama family
   (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`). API returns
   `model_not_found` (reproduced 2026-12-02 with the account key).
2. 14 call sites across 12 files hardcode those names as module constants or
   inline strings (list in section 2).
3. `_fetch_job.py:279` drops articles whose LLM analysis failed. Combined with
   (1)+(2): every cron run analyzed nothing and inserted nothing, while health
   endpoints stayed green — the "fake success" failure mode flagged by the
   architecture audit.
4. Separately, the `.env` keys for Groq (active entry) and Voyage had been
   rotated/revoked; backups existed only as commented lines.

Lesson recorded for the report: a batch pipeline that silently discards its
payload when an external dependency is misconfigured converts one bad config
into months of invisible data loss. Health checks that only probe "can the job
start" will not catch it.

## 2. Decision D1 — centralized model selection + defaults via offline A/B

Change: new `backend/app/core/model_config.py` exposing `fast_model()` /
`smart_model()` backed by `GROQ_FAST_MODEL` / `GROQ_SMART_MODEL` settings in
`core/config.py`; all consumers switched to these functions.

Offline A/B protocol (verbatim production prompts, real RSS-derived samples,
retries removed only for hard-failure counting):
- candidates: `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`
- JSON eval task (production `evaluate_article` prompt + response_format):
  n=18 each | summary task (production `generate_summary` prompt): n=12 each

Results:

| metric | gpt-oss-120b | qwen3.8-27b |
|---|---|---|
| eval JSON-mode API hard failures | 4/18 (22%) | 0/18 |
| eval schema compliance (when parsed) | 14/14 | 18/18 |
| eval median latency | ~21.5 s | ~6.8 s |
| summary avg length vs <=200-char contract | 237 (over on 6/12 runs) | 180 (compliant 12/12) |
| summary API failures | 0/12 | 0/12 |

Decision: both tiers default to `qwen/qwen3.8-27b`; `ALT_SMART_MODEL =
openai/gpt-oss-120b` documented for longer-form output. Rationale: zero
hard-failures on the critical ingestion path plus full contract compliance;
gpt-oss rejected JSON generation outright at a 22% rate under json_object mode.

Caveats recorded honestly: single experiment round per role with 3 (eval) /
2 (summary) repetitions per sample; distances between models exceed run-to-run
noise we could observe, but absolute numbers are n-limited. Raw outputs kept in
the session artifacts; metrics definition: parse+field/type/range validation
against the production schema in code (`AIAnalysis` semantics).

Note on validator bug found during the A/B: the production prompt says
"actionable_takeaway 淘汰可留空" — empty takeaway on non-hardcore articles is a
legal output, not a defect (our first scoring pass overcounted this).

## 3. Decision D2 — restore hot-path correctness bugs (P0)

Each fix ships with a focused regression test (tests/api/test_qa_helpers_regression.py):

1. Conversation-history truncation (audit item #2):
   `_qa_helpers._process_query_with_intent` used asc-order + limit(10),
   returning the OLDEST ten messages once a conversation grew. Fixed to
   desc + reverse (same pattern already used correctly by
   `thread_memory_service.py`). Effect: QA answers can actually see recent
   context again.
2. Query-endpoint ownership (audit item #3): POST /api/qa/query accepted any
   `conversation_id` without checking owner, letting a caller inject another
   user's history into their own request AND appending turns into it.
   Fix: verify conversation belongs to user before dispatch/persisting
   (404-style response otherwise, matching existing endpoint conventions);
   unknown-or-unowned ids behave as fresh conversations? — DECISION kept
   explicit in code comment; metadata updates now also carry the owner guard.
3. Settings fake-success (audit item #4): PATCH /api/notifications/settings
   acknowledged `quiet_hours` / `min_tinkering_index` with warning-only logs
   and returned 200; frequency update failures were swallowed too. Fix:
   persist what the columns support (tech_depth_threshold ↔ min_tinkering_
   index mapping, quiet-hours service delegation), return per-field status,
   never claim saved on write failure. Evidence: unit tests asserting DB-call
   effects and failure propagation.
4. Dispatcher payload validation (audit item #5): LLM-emitted action JSON was
   trusted verbatim (`json.loads(strict=False)`). Added pydantic-based
   validation of action enum + args shapes with graceful fallback to plain
   chat reply; feed_url routed through the shared URL guard (D3).
5. SSRF boundary (audit item #7): added `app/core/url_guard.py`
   (scheme allow-list, private/loopback/link-local IP blocking incl. IPv6 ULA,
   resolve-and-check before outbound fetches) applied to scheduled RSS fetch,
   feed preview/custom-feed parsing, web scraper and subscription path; removed
   `verify=False` TLS bypass in feeds health check. Residual TOCTOU risk
   (DNS rebinding between check and fetch) documented as known limitation —
   acceptable for course scope, revisit if exposed beyond localhost ingress.

## 4. Decision D3 — tool registry refactor (P1 agent core) [x] DONE

Replaced the ~230-line if/elif executor in `_qa_helpers` with a typed,
single-source-of-truth registry (`app/qa_agent/action_registry.py`) so that:
- dispatcher prompt text is generated from the same table that validates args
  (`render_actions_catalog()` — verified byte-equivalent to the historical
  hand-written list by test, so model-facing behaviour did not drift)
- Python keeps authorization/validation/side-effect control (no framework);
  `ActionContext` carries only what handlers may legitimately touch
- per-action counters (`TOOL_CALL_STATS`, incl. `__degraded_fallback__` and
  `__unknown_action__`) give benchmark metrics required by the final report
- executor isolation: any handler exception degrades to chat fallback instead
  of surfacing as endpoint 500

Design notes for the report:
- `execute_action()` accepts both the validated DispatcherDecision and its
  raw model_dump() form; dicts are re-validated through one shared path.
- ActionResult decouples domain outcome from response-schema construction —
  QAQueryResponse is now assembled exactly once on the API layer (the old
  code repeated the same 8-field construction eight times).
- Deliberately NOT changed: reply-content precedence rules, exact success/
  failure strings, and intent codes (quirks preserved deliberately; the two
  "reply empty on subscribe without discord_id" quirks still exist and are
  listed under known limitations).

## 5. Decision D4 — event-level personalized recommendation (P1 main result) [x] CORE DONE

Build (offline-validated, integration behind EVENT_AGGREGATION_ENABLED flag):
`app/services/event_aggregation.py`
    normalize_url → greedy dual-gate clustering (embedding cosine OR title
    Jaccard, both additionally time-windowed) → representative selection →
    transparent score(preference, importance, freshness) → explicit
    suppress-below-threshold accounting → stable event ids.

Wired into:
- proactive DM path (`_build_recommendations`): events own the payload;
  learning-path mixing kept for parity; legacy ranking retained verbatim as
  fallback + A/B arm (flag or crash degrades to it)
- Discord embeds show 「同事件其他來源」 links + per-signal footer
- cross-path dedupe: proactive deliveries now record into dm_sent_articles
  so the digest path can exclude them (previously the two paths never saw
  each other)

Calibration evidence (2026-12-02 live old-project corpus, honest numbers):
- adjacent-pair Voyage cosine distribution on a 300-item arXiv-heavy slice:
  p95≈0.73 / p99≈0.78, background max 0.83 → embedding gate default 0.80
- unrelated-title Jaccard p95≈0.21, top honest duplicates ≈0.5 → title gate 0.45
- historical run: 600 articles → 598 clusters (2 collapsed), suppression
  sampled at min_score=0.30 removed 277 stale/no-signal items (preview-only
  override param; production keeps MIN_EVENT_SCORE=0.42 where fresh+personalized
  scores land ≥~0.5). Production duplicate-collapse rate is 未驗證 until a real
  multi-source fetch cycle runs — flagged honestly in metrics JSON.

Known mock/test pitfalls discovered while building (recorded for future sessions):
- postgrest-style mocks must emulate `.not_.is_(...)` chains explicitly
- import-time threshold constants: experiments MUST set env before import
- 8-dim sine-lattice test embeddings collide spuriously; use near-orthogonal
  basis fixtures instead

## 6. Key swaps performed on 2026-12-02 (.env, local only — Render untouched)

Verified pairs (probe results): Groq backup key OK (11-model catalog, no
llama), Voyage render-key OK (1024-dim), Supabase OLD-project pair OK;
the us-project secrets present locally both fail 401 (flagged to Luke for
render-side rotation later). Local dev therefore points at the old project —
read/write capable, historic data through 2026-05.

## 7. Test evidence log

- Baseline (pre-change, branch feat/p0-p1-python-final == 26cafb5):
  `1681 passed, 1396 skipped, 0 failed` (243 s, mocked env identical to CI).
- Post-D1/D2 run: filled after full-suite rerun (see git log + CI when pushed).
