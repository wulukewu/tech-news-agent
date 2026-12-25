'use client';

import { RefreshCw, CheckCircle, AlertCircle, PlayCircle, PauseCircle } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatDistanceToNow } from 'date-fns';
import { zhTW, enUS } from 'date-fns/locale';
import type { SchedulerStatus } from '../types';
import { useI18n } from '@/contexts/I18nContext';
import { formatSchedulerIssue } from '@/lib/i18n-utils';

export interface SchedulerStatusWidgetProps {
  status: SchedulerStatus;
  isTriggering?: boolean;
  onTrigger?: () => void;
}

export function SchedulerStatusWidget({
  status,
  isTriggering = false,
  onTrigger,
}: SchedulerStatusWidgetProps) {
  const { t, locale } = useI18n();
  const relative = (date: Date) =>
    formatDistanceToNow(date, { addSuffix: true, locale: locale === 'zh-TW' ? zhTW : enUS });

  const badge = !status.isEnabled
    ? { variant: 'secondary' as const, text: t('scheduler.disabled'), icon: PauseCircle }
    : status.isHealthy
      ? { variant: 'default' as const, text: t('ui.healthy'), icon: CheckCircle }
      : { variant: 'destructive' as const, text: t('scheduler.abnormal'), icon: AlertCircle };
  const StatusIcon = badge.icon;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="text-base">{t('scheduler.status')}</CardTitle>
            <CardDescription>{t('scheduler.description')}</CardDescription>
          </div>
          <Badge variant={badge.variant} className="gap-1.5">
            <StatusIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {badge.text}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="text-muted-foreground">{t('scheduler.last-execution')}</p>
            <p className="font-medium">
              {status.lastExecutionTime
                ? relative(status.lastExecutionTime)
                : t('scheduler.not-executed')}
              {status.lastExecutionTime && status.articlesProcessed > 0 && (
                <span className="ml-2 text-muted-foreground">
                  ({t('scheduler.articles-processed', { count: status.articlesProcessed })})
                </span>
              )}
            </p>
          </div>
          {status.nextExecutionTime && (
            <div className="space-y-1">
              <p className="text-muted-foreground">{t('scheduler.next-scheduled')}</p>
              <p className="font-medium">{relative(status.nextExecutionTime)}</p>
            </div>
          )}
        </div>

        {status.totalOperations > 0 && (
          <div className="space-y-2 rounded-lg bg-muted/50 p-3">
            <p className="font-medium">{t('scheduler.execution-stats')}</p>
            <dl className="grid grid-cols-3 gap-4">
              {[
                [t('scheduler.total-operations'), status.totalOperations],
                [t('scheduler.success'), status.totalOperations - status.failedOperations],
                [t('scheduler.failed'), status.failedOperations],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {status.issues && status.issues.length > 0 && (
          <div className="space-y-1 rounded-lg border p-3">
            <p className="font-medium">{t('scheduler.health-issues')}</p>
            <ul className="list-inside list-disc text-muted-foreground">
              {status.issues.map((issue, index) => (
                <li key={index}>{formatSchedulerIssue(t, issue)}</li>
              ))}
            </ul>
          </div>
        )}

        {onTrigger && status.isEnabled && (
          <Button
            onClick={onTrigger}
            disabled={isTriggering}
            className="min-h-[44px] w-full gap-2"
            variant="outline"
          >
            {isTriggering ? (
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
            )}
            {isTriggering ? t('scheduler.triggering') : t('scheduler.manual-trigger')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
