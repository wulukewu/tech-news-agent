'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshButton } from '@/components/ui/refresh-button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorMessage } from '@/components/ui/error-message';
import { SettingsHeader } from '@/components/layout';
import { useI18n } from '@/contexts/I18nContext';
import {
  FeedHealthCard,
  ManualFetchDialog,
  SchedulerStatusWidget,
  SystemHealthCard,
} from '@/features/system-monitor/components';
import {
  systemStatusKeys,
  useSystemStatus,
  useTriggerManualFetch,
} from '@/features/system-monitor/hooks/useSystemStatus';

export default function SystemStatusSettingsPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [showConfirm, setShowConfirm] = useState(false);
  const { data, isLoading, isFetching, error, refetch } = useSystemStatus();
  const triggerMutation = useTriggerManualFetch();

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('pages.system-status.title')}
        description={t('pages.system-status.description')}
        action={
          <RefreshButton
            isLoading={isFetching}
            className="min-h-[44px]"
            onClick={() => {
              refetch();
              queryClient.invalidateQueries({ queryKey: systemStatusKeys.feeds });
            }}
          >
            {t('pages.system-status.refresh')}
          </RefreshButton>
        }
      />

      {isLoading ? (
        <Skeleton className="h-40 rounded-lg" />
      ) : error || !data ? (
        <ErrorMessage message={t('pages.system-status.load-error')} onRetry={() => refetch()} />
      ) : (
        <>
          <SchedulerStatusWidget
            status={data.scheduler}
            isTriggering={triggerMutation.isPending}
            onTrigger={() => setShowConfirm(true)}
          />
          <SystemHealthCard health={data.health} />
        </>
      )}

      <FeedHealthCard />

      <ManualFetchDialog
        open={showConfirm}
        onOpenChange={setShowConfirm}
        onConfirm={() => triggerMutation.mutate()}
        isLoading={triggerMutation.isPending}
      />
    </div>
  );
}
