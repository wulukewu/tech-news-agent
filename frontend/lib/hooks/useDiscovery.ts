import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/contexts/UserContext';
import { fetchDiscovery } from '@/lib/api/discovery';
import { articleKeys } from './useArticles';

export function useDiscovery() {
  const { user } = useUser();
  return useQuery({
    queryKey: ['discovery', user?.id],
    queryFn: fetchDiscovery,
    enabled: !!user,
    refetchOnMount: 'always',
  });
}

export function useRefreshDiscovery() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['discovery'] }),
      client.invalidateQueries({ queryKey: articleKeys.today() }),
    ]);
}
