'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { ErrorMessage } from '@/components/ui/error-message';
import { toast } from '@/lib/toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SettingsHeader } from '@/components/layout';
import { getNotificationSettings, updateNotificationSettings } from '@/lib/api/notifications';
import { NotificationSettings } from '@/types/notification';
import { QuietHoursSettings } from '@/features/notifications/components/QuietHoursSettings';
import { TinkeringIndexThreshold } from '@/features/notifications/components/TinkeringIndexThreshold';
import { FeedNotificationSettings } from '@/features/notifications/components/FeedNotificationSettings';
import { PersonalizedNotificationSettings } from '@/features/notifications/components/PersonalizedNotificationSettings';
import { ProactiveFrequencySettings } from '@/features/notifications/components/ProactiveFrequencySettings';
import { Bell, Moon, Cpu, Rss } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';

export default function NotificationSettingsPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);

  const {
    data: settings,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['notificationSettings'],
    queryFn: getNotificationSettings,
    staleTime: 0,
  });

  const updateMutation = useMutation({
    mutationFn: (updates: Partial<NotificationSettings>) => updateNotificationSettings(updates),
    onMutate: () => setIsSaving(true),
    onSuccess: (updatedSettings) => {
      queryClient.setQueryData(['notificationSettings'], updatedSettings);
      queryClient.invalidateQueries({ queryKey: ['notificationPreferences'] });
      queryClient.invalidateQueries({ queryKey: ['notificationStatus'] });
      toast.success(t('success.settings-saved'));
    },
    onError: () => toast.error(t('errors.server-error')),
    onSettled: () => setIsSaving(false),
  });

  const handleUpdate = (updates: Partial<NotificationSettings>) => {
    updateMutation.mutate(updates);
  };

  const header = (
    <SettingsHeader
      title={t('settings.notifications.title')}
      description={t('settings.notifications.description')}
    />
  );

  if (isLoading) {
    return (
      <div className="space-y-6">
        {header}
        <div className="flex min-h-[200px] items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorMessage
          message={(error as Error).message || t('errors.server-error')}
          onRetry={() => queryClient.invalidateQueries({ queryKey: ['notificationSettings'] })}
        />
      </div>
    );
  }

  if (!settings) return null;

  return (
    <div className="space-y-6">
      {header}

      <Tabs
        defaultValue="schedule"
        className="space-y-4 animate-in fade-in-0 slide-in-from-bottom-2 duration-400 ease-out"
      >
        <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4">
          {[
            { value: 'schedule', icon: Bell, label: t('settings.notifications.tab-schedule') },
            {
              value: 'quiet-hours',
              icon: Moon,
              label: t('settings.notifications.tab-quiet-hours'),
            },
            { value: 'filters', icon: Cpu, label: t('settings.notifications.tab-filters') },
            { value: 'feeds', icon: Rss, label: t('settings.notifications.tab-feeds') },
          ].map((tab, index) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="flex min-h-[44px] items-center gap-1.5 py-2 text-xs sm:text-sm transition-all duration-300 hover:scale-[1.02] animate-in slide-in-from-left-2 fade-in-0 duration-300 ease-out"
              style={{ animationDelay: `${100 + index * 50}ms`, animationFillMode: 'both' }}
            >
              <tab.icon className="h-3.5 w-3.5 flex-shrink-0 transition-transform duration-300 hover:scale-[1.05]" />
              <span>{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent
          value="schedule"
          className="space-y-4 animate-in fade-in-0 slide-in-from-right-2 duration-300 ease-out"
        >
          <PersonalizedNotificationSettings />
          <ProactiveFrequencySettings />
        </TabsContent>

        <TabsContent
          value="quiet-hours"
          className="animate-in fade-in-0 slide-in-from-right-2 duration-300 ease-out"
        >
          <QuietHoursSettings
            quietHours={
              settings && typeof settings === 'object' && 'quietHours' in settings
                ? settings.quietHours
                : undefined
            }
            onQuietHoursChange={(quietHours) => handleUpdate({ quietHours })}
            disabled={isSaving}
          />
        </TabsContent>

        <TabsContent
          value="filters"
          className="animate-in fade-in-0 slide-in-from-right-2 duration-300 ease-out"
        >
          <TinkeringIndexThreshold
            threshold={
              settings && typeof settings === 'object' && 'minTinkeringIndex' in settings
                ? settings.minTinkeringIndex
                : undefined
            }
            onThresholdChange={(minTinkeringIndex) => handleUpdate({ minTinkeringIndex })}
            disabled={isSaving}
          />
        </TabsContent>

        <TabsContent
          value="feeds"
          className="animate-in fade-in-0 slide-in-from-right-2 duration-300 ease-out"
        >
          <FeedNotificationSettings
            feedSettings={
              settings && typeof settings === 'object' && 'feedSettings' in settings
                ? settings.feedSettings
                : undefined
            }
            onFeedSettingsChange={(feedSettings) => handleUpdate({ feedSettings })}
            disabled={isSaving}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
