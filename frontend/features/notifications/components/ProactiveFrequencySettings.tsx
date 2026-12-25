'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sparkles } from 'lucide-react';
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
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 text-muted-foreground" />
          <div>
            <CardTitle>{t('settings.notifications.proactive-title')}</CardTitle>
            <CardDescription>{t('settings.notifications.proactive-desc')}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Select
          value={data?.frequency ?? 'daily'}
          onValueChange={(v) => mutation.mutate(v as ProactiveFrequency)}
          disabled={isLoading || mutation.isPending}
        >
          <SelectTrigger
            className="h-11 w-48"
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
      </CardContent>
    </Card>
  );
}
