'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingRow } from '@/components/layout';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/lib/toast';
import {
  getProactiveFrequency,
  updateProactiveFrequency,
  ProactiveFrequency,
} from '@/lib/api/notifications';
import { useI18n } from '@/contexts/I18nContext';

const FREQUENCY_KEYS = {
  daily: 'settings.notifications.proactive-daily',
  every_two_days: 'settings.notifications.proactive-every-two-days',
  weekly: 'settings.notifications.proactive-weekly',
} as const;

export function ProactiveFrequencySettings() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['proactiveFrequency'],
    queryFn: getProactiveFrequency,
  });

  const mutation = useMutation({
    mutationFn: updateProactiveFrequency,
    onSuccess: (updated) => {
      queryClient.setQueryData(['proactiveFrequency'], updated);
      toast.success(t('success.settings-saved'));
    },
    onError: () => toast.error(t('errors.server-error')),
  });

  return (
    <SettingRow
      title={t('settings.notifications.proactive-title')}
      description={t('settings.notifications.proactive-desc')}
    >
      <Select
        value={data?.frequency ?? 'daily'}
        onValueChange={(v) => mutation.mutate(v as ProactiveFrequency)}
        disabled={isLoading || mutation.isPending}
      >
        <SelectTrigger
          className="h-11 w-full"
          aria-label={t('settings.notifications.proactive-title')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(FREQUENCY_KEYS) as ProactiveFrequency[]).map((freq) => (
            <SelectItem key={freq} value={freq}>
              {t(FREQUENCY_KEYS[freq])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
