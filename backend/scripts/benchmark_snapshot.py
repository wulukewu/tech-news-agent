"""Snapshot the dev Supabase article corpus into a frozen benchmark fixture.

Read-only: performs SELECTs only. Writes a JSONL fixture plus a stats sidecar
(row count, sha256, date range) so every later benchmark run compares against
an identical corpus.

Usage:
    python scripts/benchmark_snapshot.py [--limit 1000]

Output:
    tests/fixtures/benchmark/corpus-<YYYYMMDD>.jsonl
    tests/fixtures/benchmark/corpus-<YYYYMMDD>.meta.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # backend/

from dotenv import load_dotenv  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]
# The compose stack reads the repo-root .env; prefer that, fall back to backend/.
load_dotenv(BACKEND.parent / ".env")
load_dotenv(BACKEND / ".env")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=2000)
    args = parser.parse_args()

    from supabase import create_client

    url = os.environ["SUPABASE_URL"]
    client = create_client(url, os.environ["SUPABASE_KEY"])

    rows: list[dict] = []
    page = 0
    page_size = 500
    while len(rows) < args.limit:
        resp = (
            client.table("articles")
            .select("id,title,url,category,ai_summary,published_at,feed_id")
            .order("published_at", desc=True)
            .range(page * page_size, (page + 1) * page_size - 1)
            .execute()
        )
        batch = resp.data or []
        if not batch:
            break
        rows.extend(batch)
        page += 1
    rows = rows[: args.limit]

    dates = sorted(r.get("published_at") or "" for r in rows if r.get("published_at"))
    body = "\n".join(json.dumps(r, ensure_ascii=False, sort_keys=True) for r in rows)
    sha = hashlib.sha256(body.encode()).hexdigest()[:16]

    out_dir = BACKEND / "tests" / "fixtures" / "benchmark"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    jsonl_path = out_dir / f"corpus-{stamp}.jsonl.gz"
    meta_path = out_dir / f"corpus-{stamp}.meta.json"
    import gzip

    with gzip.open(jsonl_path, "wt", encoding="utf-8") as fh:
        fh.write(body + "\n")

    categories: dict[str, int] = {}
    for r in rows:
        c = r.get("category") or "(none)"
        categories[c] = categories.get(c, 0) + 1

    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "supabase_project": url.split("//")[1].split(".")[0],
        "rows": len(rows),
        "sha256_16": sha,
        "published_range": [dates[0] if dates else None, dates[-1] if dates else None],
        "categories": dict(sorted(categories.items(), key=lambda kv: -kv[1])),
        "fields": ["id", "title", "url", "category", "ai_summary", "published_at", "feed_id"],
        "notes": "Frozen read-only snapshot of the dev database for final-project benchmarks.",
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {jsonl_path} ({len(rows)} rows)")
    print(json.dumps({k: meta[k] for k in ("rows", "sha256_16", "published_range")}, indent=2))
    print("top categories:", list(meta["categories"].items())[:8])


if __name__ == "__main__":
    main()
