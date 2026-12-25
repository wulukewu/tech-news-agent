'use client';

import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { Bell, BellOff, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FeedHealthIndicator } from '@/features/subscriptions/components/FeedHealthIndicator';
import { useI18n } from '@/contexts/I18nContext';
import type { Feed } from '@/types/feed';

interface FeedRowProps {
  feed: Feed;
  busy: boolean;
  onToggle: () => void;
  onToggleNotification: () => void;
  onDelete: () => void;
}

export function FeedRow({ feed, busy, onToggle, onToggleNotification, onDelete }: FeedRowProps) {
  const { t, locale } = useI18n();
  const latest = feed.latest_article_at
    ? formatDistanceToNow(new Date(feed.latest_article_at), {
        addSuffix: true,
        locale: locale === 'zh-TW' ? zhTW : enUS,
      })
    : null;

  return (
    <li className="flex min-w-0 items-start rounded-lg border p-2">
      <label
        htmlFor={feed.id}
        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center"
      >
        <Checkbox
          id={feed.id}
          className="h-5 w-5 min-h-0 min-w-0"
          checked={feed.is_subscribed}
          onCheckedChange={onToggle}
          disabled={busy}
          aria-label={t('subscriptions.subscribe-feed', { name: feed.name })}
        />
      </label>
      <div className="min-w-0 flex-1 space-y-1 py-2 pr-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium">{feed.name}</span>
          {feed.is_custom && <Badge variant="secondary">{t('subscriptions.custom-feed')}</Badge>}
        </div>
        <a
          href={feed.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block truncate text-xs text-muted-foreground hover:underline"
        >
          {feed.url}
        </a>
        <FeedHealthIndicator
          status={feed.health_status ?? 'unknown'}
          lastUpdateTime={feed.last_updated}
        />
        {!!feed.total_articles && (
          <p className="text-xs text-muted-foreground">
            {[
              t('subscriptions.article-count', { count: feed.total_articles }),
              t('ui.articles-this-week', { count: feed.articles_this_week ?? 0 }),
              feed.average_tinkering_index
                ? t('subscriptions.average-depth', {
                    value: feed.average_tinkering_index.toFixed(1),
                  })
                : null,
              latest ? t('subscriptions.latest-article', { time: latest }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {(feed.is_subscribed || feed.is_custom) && (
          <div className="flex flex-wrap gap-1">
            {feed.is_subscribed && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onToggleNotification}
                aria-pressed={!!feed.notification_enabled}
                className="min-h-[44px] gap-1.5 px-2"
              >
                {feed.notification_enabled ? (
                  <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {feed.notification_enabled
                  ? t('subscriptions.notification-enabled')
                  : t('subscriptions.enable-notification')}
              </Button>
            )}
            {feed.is_custom && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onDelete}
                className="min-h-[44px] gap-1.5 px-2 text-destructive hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {t('subscriptions.delete-feed')}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
