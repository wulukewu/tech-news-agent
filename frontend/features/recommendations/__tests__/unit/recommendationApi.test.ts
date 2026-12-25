/**
 * Tests for recommendation API service
 *
 * Tests the API service functions for recommendations
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';

// Mock the API client before importing the module
vi.mock('@/lib/api/client', () => {
  const mockApiClient = {
    get: vi.fn(),
    post: vi.fn(),
  };

  const mockHandleApiError = vi.fn((error) => ({
    code: 'API_ERROR',
    message: error.message || 'API Error',
    timestamp: new Date().toISOString(),
  }));

  return {
    apiClient: mockApiClient,
    handleApiError: mockHandleApiError,
  };
});

import { getRecommendations, dismissRecommendation } from '../../services/recommendationApi';

// Get the mocked functions
import { apiClient, handleApiError } from '@/lib/api/client';
const mockApiClient = vi.mocked(apiClient);
const mockHandleApiError = vi.mocked(handleApiError);

describe('recommendationApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getRecommendations', () => {
    const body = {
      success: true,
      data: {
        recommendations: [
          {
            id: 'rec1',
            article_id: 'article1',
            title: 'Test Article',
            url: 'https://example.com',
            feedName: 'Test Feed',
            category: 'Programming',
            publishedAt: '2024-01-01T00:00:00Z',
            tinkeringIndex: 4,
            aiSummary: 'Test summary',
            reason: 'Because',
            confidence: 0.8,
            generatedAt: '2024-01-01T00:00:00Z',
          },
        ],
        totalCount: 1,
        hasSufficientData: true,
        minRatingsRequired: 3,
        userRatingCount: 5,
      },
    };

    it('should unwrap the response and nest the article', async () => {
      mockApiClient.get.mockResolvedValue({ data: body });

      const result = await getRecommendations();

      expect(mockApiClient.get).toHaveBeenCalledWith('/api/v1/recommendations', {
        params: { limit: undefined },
      });
      expect(result.hasSufficientData).toBe(true);
      expect(result.recommendations[0].article).toMatchObject({
        id: 'article1',
        title: 'Test Article',
      });
    });

    it('should fetch recommendations with limit', async () => {
      mockApiClient.get.mockResolvedValue({ data: body });

      await getRecommendations(5);

      expect(mockApiClient.get).toHaveBeenCalledWith('/api/v1/recommendations', {
        params: { limit: 5 },
      });
    });

    it('should handle API errors', async () => {
      const mockError = new Error('Network Error');
      mockApiClient.get.mockRejectedValue(mockError);

      await expect(getRecommendations()).rejects.toThrow('Network Error');
    });
  });

  describe('dismissRecommendation', () => {
    it('should dismiss recommendation successfully', async () => {
      mockApiClient.post.mockResolvedValue({ data: {} });

      const request = { recommendationId: 'rec1' };
      await dismissRecommendation(request);

      expect(mockApiClient.post).toHaveBeenCalledWith('/api/v1/recommendations/dismiss', {
        recommendation_id: request.recommendationId,
      });
    });

    it('should handle dismiss errors', async () => {
      const mockError = new Error('Dismiss Error');
      mockApiClient.post.mockRejectedValue(mockError);

      const request = { recommendationId: 'rec1' };
      await expect(dismissRecommendation(request)).rejects.toThrow('Dismiss Error');
    });
  });
});
