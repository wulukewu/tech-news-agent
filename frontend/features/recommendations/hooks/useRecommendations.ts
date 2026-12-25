/**
 * Recommendations React Query Hooks
 *
 * Provides hooks for fetching and managing recommendations with caching
 *
 * Validates Requirements 3.1-3.10
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getRecommendations, dismissRecommendation } from '../services/recommendationApi';
import { DismissRecommendationRequest } from '@/types/recommendation';

/**
 * Query keys for recommendations
 */
export const recommendationKeys = {
  all: ['recommendations'] as const,
  list: (limit?: number) => [...recommendationKeys.all, 'list', limit] as const,
};

/**
 * Hook to fetch recommendations
 *
 * Validates: Requirements 3.1, 3.2
 */
export function useRecommendations(limit?: number) {
  return useQuery({
    queryKey: recommendationKeys.list(limit),
    queryFn: () => getRecommendations(limit),
    staleTime: 10 * 60 * 1000, // 10 minutes
    gcTime: 30 * 60 * 1000, // 30 minutes
  });
}

/**
 * Hook to dismiss a recommendation
 *
 * Validates: Requirement 3.7
 */
export function useDismissRecommendation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: DismissRecommendationRequest) => dismissRecommendation(request),
    onSuccess: () => {
      // Invalidate recommendation queries to refetch
      queryClient.invalidateQueries({ queryKey: recommendationKeys.all });
    },
  });
}
