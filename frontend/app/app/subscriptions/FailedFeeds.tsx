'use client';

import { AlertTriangle } from 'lucide-react';
import { FeedHealthIndicator } from '@/features/subscriptions/components/FeedHealthIndicator';
import { useI18n } from '@/contexts/I18nContext';
import type { Feed } from '@/types/feed';

/** Subscribed feeds the scheduler is not getting anything from */
export function FailedFeeds({ feeds }: { feeds: Feed[] }) {
  const { t } = useI18n();

  if (feeds.length === 0) return null;

  return (
    <details className="group rounded-lg border bg-card">
      <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 px-4 py-2 text-sm font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        {t('subscriptions.failed-title', { count: feeds.length })}
        <span className="ml-auto font-normal text-muted-foreground group-open:hidden">
          {t('subscriptions.failed-hint')}
        </span>
      </summary>
      <ul className="grid max-h-64 gap-x-6 gap-y-3 overflow-y-auto px-4 pb-4 sm:grid-cols-2 lg:grid-cols-3">
        {feeds.map((feed) => (
          <li key={feed.id} className="min-w-0">
            <a
              href={feed.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block truncate text-sm font-medium hover:underline"
              title={feed.url}
            >
              {feed.name}
            </a>
            <FeedHealthIndicator
              status={feed.health_status ?? 'unknown'}
              lastUpdateTime={feed.last_updated}
            />
          </li>
        ))}
      </ul>
    </details>
  );
}
