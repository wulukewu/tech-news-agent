'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Button } from '@/components/ui/button';
import { BookmarkPlus, Star, Clock, Zap, Send, History } from 'lucide-react';
import { toast } from '@/lib/toast';
import { format } from 'date-fns';
import { zhTW, enUS } from 'date-fns/locale';
import Link from 'next/link';
import { apiClient } from '@/lib/api/client';
import { SettingsHeader } from '@/components/layout';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/contexts/I18nContext';
import {
  getReminderSettings,
  updateReminderSettings,
  testReminder,
  type ReminderSettings,
  type ReminderStats,
} from '@/lib/api/reminders';

export default function RemindersSettingsPage() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();

  // Local state for sliders to provide smooth UX
  const [localCooldown, setLocalCooldown] = useState<number | null>(null);
  const [localSimilarity, setLocalSimilarity] = useState<number | null>(null);
  const [isTestingReminder, setIsTestingReminder] = useState(false);

  const { data: settings, isLoading } = useQuery({
    queryKey: ['reminder-settings'],
    queryFn: getReminderSettings,
  });

  const { data: stats } = useQuery({
    queryKey: ['reminder-stats'],
    queryFn: async () => (await apiClient.get<ReminderStats>('/api/reminders/stats')).data,
    enabled: !!settings?.reminder_enabled,
  });

  const mutation = useMutation({
    mutationFn: updateReminderSettings,
    onSuccess: (data) => {
      queryClient.setQueryData(['reminder-settings'], data);
      // Clear local state after successful update
      setLocalCooldown(null);
      setLocalSimilarity(null);
      toast.success(t('success.settings-saved'));
    },
    onError: (e: any) => {
      // Reset local state on error
      setLocalCooldown(null);
      setLocalSimilarity(null);
      toast.error(e?.response?.data?.detail || t('errors.server-error'));
    },
  });

  const update = (patch: Partial<ReminderSettings>) => {
    if (!settings) return;
    mutation.mutate({ ...settings, ...patch });
  };

  const handleTestReminder = async () => {
    setIsTestingReminder(true);
    try {
      const result = await testReminder();
      toast.success(result.message);
    } catch (error: any) {
      toast.error(error?.response?.data?.detail || t('errors.server-error'));
    } finally {
      setIsTestingReminder(false);
    }
  };

  if (isLoading || !settings) {
    return (
      <div className="space-y-6">
        <SettingsHeader
          title={t('pages.reminders.title')}
          description={t('pages.reminders.description')}
        />
        <Skeleton className="h-40 rounded-lg" />
      </div>
    );
  }

  const displayCooldown = localCooldown ?? settings.reminder_cooldown_hours;
  const displaySimilarity = localSimilarity ?? Math.round(settings.reminder_min_similarity * 100);

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('pages.reminders.title')}
        description={t('pages.reminders.description')}
      />

      {/* Statistics Card */}
      {settings?.reminder_enabled && stats && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              {t('pages.reminders.stats-extra.weekly-stats')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">
                  {t('pages.reminders.stats-extra.sent-count')}
                </p>
                <p className="text-lg font-semibold">{stats.week_sent_count}</p>
              </div>
              <div>
                <p className="text-muted-foreground">
                  {t('pages.reminders.stats-extra.click-rate')}
                </p>
                <p className="text-lg font-semibold">{stats.click_rate}%</p>
              </div>
            </div>
            {stats.last_reminder_at && (
              <p className="text-xs text-muted-foreground mt-3">
                {t('pages.reminders.stats-extra.last-reminder', {
                  time: format(new Date(stats.last_reminder_at), 'PPp', {
                    locale: locale === 'zh-TW' ? zhTW : enUS,
                  }),
                })}
                {stats.last_reminder_type === 'add'
                  ? t('pages.reminders.stats-extra.trigger-add-inline')
                  : t('pages.reminders.stats-extra.trigger-rate-inline')}
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                size="sm"
                onClick={handleTestReminder}
                disabled={isTestingReminder}
                className="min-h-[44px] flex-1"
              >
                <Send className="w-4 h-4 mr-2" />
                {isTestingReminder
                  ? t('pages.reminders.stats-extra.testing')
                  : t('pages.reminders.stats-extra.test-reminder')}
              </Button>
              <Button variant="outline" size="sm" asChild className="min-h-[44px] flex-1">
                <Link href="/app/settings/reminders/history">
                  <History className="w-4 h-4 mr-2" />
                  {t('pages.reminders.stats-extra.view-history')}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Master toggle */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Zap className="h-5 w-5 text-primary" />
              <div>
                <p className="font-medium">{t('pages.reminders.enable')}</p>
                <p className="text-sm text-muted-foreground">{t('pages.reminders.enable-desc')}</p>
              </div>
            </div>
            <Switch
              checked={settings.reminder_enabled}
              aria-label={t('pages.reminders.enable')}
              onCheckedChange={(v) => update({ reminder_enabled: v })}
              disabled={mutation.isPending}
            />
          </div>
        </CardContent>
      </Card>

      {/* Triggers */}
      <Card className={!settings.reminder_enabled ? 'opacity-50 pointer-events-none' : ''}>
        <CardHeader>
          <CardTitle className="text-base">{t('pages.reminders.triggers')}</CardTitle>
          <CardDescription>{t('pages.reminders.triggers-desc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BookmarkPlus className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">{t('pages.reminders.on-add')}</p>
                <p className="text-xs text-muted-foreground">{t('pages.reminders.on-add-desc')}</p>
              </div>
            </div>
            <Switch
              checked={settings.reminder_on_add}
              aria-label={t('pages.reminders.on-add')}
              onCheckedChange={(v) => update({ reminder_on_add: v })}
              disabled={mutation.isPending}
            />
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Star className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">{t('pages.reminders.on-rate')}</p>
                <p className="text-xs text-muted-foreground">{t('pages.reminders.on-rate-desc')}</p>
              </div>
            </div>
            <Switch
              checked={settings.reminder_on_rate}
              aria-label={t('pages.reminders.on-rate')}
              onCheckedChange={(v) => update({ reminder_on_rate: v })}
              disabled={mutation.isPending}
            />
          </div>
        </CardContent>
      </Card>

      {/* Advanced */}
      <Card className={!settings.reminder_enabled ? 'opacity-50 pointer-events-none' : ''}>
        <CardHeader>
          <CardTitle className="text-base">{t('pages.reminders.advanced')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <Label>{t('pages.reminders.cooldown')}</Label>
              </div>
              <span className="text-sm font-medium tabular-nums">
                {displayCooldown === 0
                  ? t('pages.reminders.cooldown-value-none')
                  : t('pages.reminders.cooldown-value', { hours: displayCooldown })}
              </span>
            </div>
            <Slider
              min={0}
              max={24}
              step={1}
              value={[displayCooldown]}
              onValueChange={([v]) => setLocalCooldown(v)}
              onValueCommit={([v]) => {
                update({ reminder_cooldown_hours: v });
              }}
              disabled={mutation.isPending}
            />
            <p className="text-xs text-muted-foreground">{t('pages.reminders.cooldown-desc')}</p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>{t('pages.reminders.similarity')}</Label>
              <span className="text-sm font-medium tabular-nums">{displaySimilarity}%</span>
            </div>
            <Slider
              min={50}
              max={95}
              step={5}
              value={[displaySimilarity]}
              onValueChange={([v]) => setLocalSimilarity(v)}
              onValueCommit={([v]) => {
                update({ reminder_min_similarity: v / 100 });
              }}
              disabled={mutation.isPending}
            />
            <p className="text-xs text-muted-foreground">{t('pages.reminders.similarity-desc')}</p>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {t('pages.reminders.dm-note-before')}
        <Link href="/app/settings/notifications" className="underline">
          {t('pages.reminders.dm-note-link')}
        </Link>
        {t('pages.reminders.dm-note-after')}
      </p>
    </div>
  );
}
