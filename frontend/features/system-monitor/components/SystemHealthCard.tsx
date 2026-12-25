'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, XCircle } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { zhTW, enUS } from 'date-fns/locale';
import { useI18n } from '@/contexts/I18nContext';
import type { SystemHealth } from '../types';

export function SystemHealthCard({ health }: { health: SystemHealth }) {
  const { t, locale } = useI18n();
  const { connected, responseTime, lastChecked } = health.database;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('system.system-health')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span>{t('system.database-connection')}</span>
          <Badge variant={connected ? 'outline' : 'destructive'} className="gap-1">
            {connected ? (
              <CheckCircle2 className="h-3 w-3 text-green-600" aria-hidden="true" />
            ) : (
              <XCircle className="h-3 w-3" aria-hidden="true" />
            )}
            {connected ? t('ui.connected') : t('ui.disconnected')}
          </Badge>
        </div>
        {connected && (
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">{t('system.response-time')}</span>
            <span className="font-mono">{responseTime}ms</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{t('system.articles-24h')}</span>
          <span className="font-medium">{health.totalArticles24h}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">{t('system.last-checked')}</span>
          <span className="text-muted-foreground">
            {formatDistanceToNow(lastChecked, {
              addSuffix: true,
              locale: locale === 'zh-TW' ? zhTW : enUS,
            })}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
