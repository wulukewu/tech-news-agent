import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getSystemStatus, getFeedHealth, triggerManualFetch } from '../services/api';
import { toast } from '@/lib/toast';
import { useI18n } from '@/contexts/I18nContext';

export const systemStatusKeys = {
  all: ['system-status'] as const,
  status: () => [...systemStatusKeys.all, 'status'] as const,
  feeds: ['feed-health'] as const,
};

export function useSystemStatus(options?: { refetchInterval?: number; enabled?: boolean }) {
  return useQuery({
    queryKey: systemStatusKeys.status(),
    queryFn: getSystemStatus,
    refetchInterval: options?.refetchInterval ?? 30000,
    staleTime: 10000,
    enabled: options?.enabled ?? true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

/** The backend probes every feed URL on each call, so this is never polled. */
export function useFeedHealth() {
  return useQuery({
    queryKey: systemStatusKeys.feeds,
    queryFn: getFeedHealth,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useTriggerManualFetch() {
  const queryClient = useQueryClient();
  const { t } = useI18n();

  return useMutation({
    mutationFn: triggerManualFetch,
    onSuccess: () => {
      toast.success(t('system.fetch-triggered'));
      queryClient.invalidateQueries({ queryKey: systemStatusKeys.all });
    },
    onError: () => toast.error(t('system.fetch-trigger-failed')),
  });
}
