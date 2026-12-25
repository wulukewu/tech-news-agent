/**
 * Fetch status of a feed and the time of its last successful fetch
 */

import { CheckCircle2, AlertCircle, XCircle, Clock } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { useI18n } from '@/contexts/I18nContext';

export type FeedHealthStatus = 'healthy' | 'warning' | 'error' | 'unknown';

export interface FeedHealthIndicatorProps {
  lastUpdateTime?: Date | string | null;
  status: FeedHealthStatus;
  className?: string;
}

const STATUS = {
  healthy: {
    icon: CheckCircle2,
    key: 'subscriptions.health-ok',
    color: 'text-green-600 dark:text-green-400',
  },
  warning: {
    icon: AlertCircle,
    key: 'ui.warning',
    color: 'text-yellow-600 dark:text-yellow-400',
  },
  error: { icon: XCircle, key: 'subscriptions.health-failed', color: 'text-destructive' },
  unknown: {
    icon: Clock,
    key: 'subscriptions.health-never',
    color: 'text-muted-foreground',
  },
} as const;

export function FeedHealthIndicator({
  lastUpdateTime,
  status,
  className = '',
}: FeedHealthIndicatorProps) {
  const { t, locale } = useI18n();
  const { icon: Icon, key, color } = STATUS[status];
  const date = lastUpdateTime ? new Date(lastUpdateTime) : null;
  const time =
    date && !isNaN(date.getTime())
      ? formatDistanceToNow(date, { addSuffix: true, locale: locale === 'zh-TW' ? zhTW : enUS })
      : null;

  return (
    <div className={`flex flex-wrap items-center gap-x-2 text-xs ${className}`}>
      <span className={`inline-flex items-center gap-1 font-medium ${color}`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {t(key)}
      </span>
      <span className="text-muted-foreground">
        {time ? t('subscriptions.last-fetched', { time }) : t('ui.never-updated')}
      </span>
    </div>
  );
}
