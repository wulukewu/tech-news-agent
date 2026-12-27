'use client';

import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { Bell, BellOff, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FeedHealthIndicator } from '@/features/subscriptions/components/FeedHealthIndicator';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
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
    <li className="flex min-w-0 items-center py-1 pl-1 pr-2 transition-colors hover:bg-signal/5 focus-within:bg-signal/5 sm:py-2 sm:pl-2">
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
      <div className="min-w-0 flex-1 space-y-0.5 py-2 pr-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="break-words text-sm font-semibold sm:text-base">{feed.name}</span>
          <a
            href={feed.url}
            target="_blank"
            rel="noopener noreferrer"
            title={feed.url}
            className="min-w-0 truncate text-xs text-muted-foreground hover:underline"
          >
            {hostname(feed.url)}
          </a>
          {feed.is_custom && <Badge variant="secondary">{t('subscriptions.custom-feed')}</Badge>}
        </div>
        {feed.health_status !== 'healthy' && (
          <FeedHealthIndicator
            status={feed.health_status ?? 'unknown'}
            lastUpdateTime={feed.last_updated}
          />
        )}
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
      </div>
      {feed.is_subscribed && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleNotification}
          disabled={busy}
          aria-pressed={!!feed.notification_enabled}
          aria-label={`${t('subscriptions.enable-notification')}: ${feed.name}`}
          title={
            feed.notification_enabled
              ? t('subscriptions.notification-enabled')
              : t('subscriptions.enable-notification')
          }
          className={cn(
            'h-11 w-11 shrink-0',
            feed.notification_enabled ? 'text-primary' : 'text-muted-foreground'
          )}
        >
          {feed.notification_enabled ? (
            <Bell className="h-4 w-4" aria-hidden="true" />
          ) : (
            <BellOff className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      )}
      {feed.is_custom && (
        <Button
          variant="ghost"
          size="icon"
          onClick={onDelete}
          disabled={busy}
          aria-label={`${t('subscriptions.delete-feed')}: ${feed.name}`}
          className="h-11 w-11 shrink-0 text-muted-foreground hover:text-destructive"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </li>
  );
}

function hostname(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url;
}
