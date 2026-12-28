"""
Backfill embeddings for articles stored without one.

The scheduler does this every hour (embedding_backfill_job); run this by hand to
clear a large backlog at once. Only rows whose embedding is NULL are updated.

Usage:
    cd backend
    python scripts/backfill_embeddings.py [--limit 1000]
"""

import argparse
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.services.embedding_backfill import backfill_missing_embeddings
from app.services.supabase_service import SupabaseService


async def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill missing article embeddings")
    parser.add_argument("--limit", type=int, default=1000)
    args = parser.parse_args()

    client = SupabaseService().client
    updated, attempted = await backfill_missing_embeddings(client, limit=args.limit)
    print(f"Updated {updated} of {attempted} articles without embeddings")


if __name__ == "__main__":
    asyncio.run(main())
