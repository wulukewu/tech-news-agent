/**
 * Recommendation API Service
 */

import { apiClient, handleApiError } from '@/lib/api/client';
import { RecommendationsResponse, DismissRecommendationRequest } from '@/types/recommendation';

/** Shape returned by GET /api/v1/recommendations */
interface RecommendationDto {
  id: string;
  article_id: string;
  title: string;
  url: string;
  feedName: string;
  category: string;
  publishedAt: string | null;
  tinkeringIndex: number;
  aiSummary: string | null;
  reason: string;
  confidence: number;
  generatedAt: string;
}

export async function getRecommendations(limit?: number): Promise<RecommendationsResponse> {
  try {
    const response = await apiClient.get<{
      success: boolean;
      data: Omit<RecommendationsResponse, 'recommendations'> & {
        recommendations: RecommendationDto[];
      };
    }>('/api/v1/recommendations', { params: { limit } });
    const data = response.data.data;

    return {
      ...data,
      recommendations: data.recommendations.map((item) => ({
        id: item.id,
        reason: item.reason,
        confidence: item.confidence,
        generatedAt: item.generatedAt,
        article: {
          id: item.article_id,
          title: item.title,
          url: item.url,
          feedName: item.feedName,
          category: item.category,
          publishedAt: item.publishedAt,
          tinkeringIndex: item.tinkeringIndex,
          aiSummary: item.aiSummary,
          // The service only recommends articles that are not on the reading list
          isInReadingList: false,
        },
      })),
    };
  } catch (error: any) {
    throw new Error(handleApiError(error).message);
  }
}

export async function dismissRecommendation(request: DismissRecommendationRequest): Promise<void> {
  try {
    await apiClient.post('/api/v1/recommendations/dismiss', {
      recommendation_id: request.recommendationId,
    });
  } catch (error: any) {
    throw new Error(handleApiError(error).message);
  }
}
