'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { zhTW, enUS } from 'date-fns/locale';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorMessage } from '@/components/ui/error-message';
import { useI18n } from '@/contexts/I18nContext';
import { useFeedHealth } from '../hooks/useSystemStatus';

const PAGE_SIZE = 5;

export function FeedHealthCard() {
  const { t, locale } = useI18n();
  const { data: feeds, isLoading, error, refetch } = useFeedHealth();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const failing = feeds?.filter((feed) => !feed.isHealthy) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('system.feed-health')}</CardTitle>
        <CardDescription>{t('system.feed-health-desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {isLoading ? (
          <Skeleton className="h-24" />
        ) : error || !feeds ? (
          <ErrorMessage message={t('errors.server-error')} onRetry={() => refetch()} />
        ) : (
          <>
            <p className="font-medium">
              {t('system.feed-health-summary', {
                total: feeds.length,
                failing: failing.length,
              })}
            </p>
            {failing.length > 0 && (
              <ul className="divide-y">
                {failing.slice(0, visibleCount).map((feed) => (
                  <li key={feed.id} className="py-2">
                    <p className="font-medium">{feed.name}</p>
                    <p className="break-all text-xs text-muted-foreground">{feed.url}</p>
                    <p className="text-xs text-muted-foreground">
                      {t('ui.last-fetch')}:{' '}
                      {feed.lastFetched
                        ? formatDistanceToNow(feed.lastFetched, {
                            addSuffix: true,
                            locale: locale === 'zh-TW' ? zhTW : enUS,
                          })
                        : t('ui.never')}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {failing.length > visibleCount && (
              <Button
                variant="outline"
                className="min-h-[44px] w-full"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE * 2)}
              >
                {t('buttons.load-more')}
              </Button>
            )}
            <Button variant="link" asChild className="min-h-[44px] px-0">
              <Link href="/app/subscriptions">{t('system.manage-subscriptions')}</Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
