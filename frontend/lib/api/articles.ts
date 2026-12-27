import { apiClient } from './client';
import type { Article, ArticleListResponse, ReadingGuide, TodayPicks } from '@/types/article';

/**
 * Articles API functions
 *
 * Validates Requirements 7.5, 10.2:
 * - 7.5: THE API client SHALL provide fetchMyArticles(page, pageSize) function
 * - 10.2: THE page SHALL fetch articles from GET /api/articles/me endpoint
 */

/**
 * Fetch all available article categories
 *
 * @returns Promise resolving to array of category names
 */
export async function fetchCategories(): Promise<string[]> {
  const response = await apiClient.get<{ success: boolean; data: { categories: string[] } }>(
    '/api/articles/categories'
  );
  return response.data.data.categories;
}

export interface ArticleQuery {
  categories?: string[];
  search?: string;
  minTinkering?: number;
  sort?: 'latest' | 'tinkering';
}

/**
 * Fetch one page of articles from the user's subscribed feeds
 */
export async function fetchMyArticles(
  page: number = 1,
  pageSize: number = 20,
  query: ArticleQuery = {}
): Promise<ArticleListResponse> {
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  query.categories?.forEach((category) => params.append('category', category));
  if (query.search) params.set('search', query.search);
  if (query.minTinkering) params.set('min_tinkering', String(query.minTinkering));
  if (query.sort) params.set('sort', query.sort);

  const response = await apiClient.get<{
    success: boolean;
    data: Article[];
    pagination: {
      total_count: number;
      page: number;
      page_size: number;
      total_pages: number;
      has_next: boolean;
      has_previous: boolean;
    };
  }>(`/api/articles/me?${params.toString()}`);

  // Transform backend response to frontend format
  return {
    articles: response.data.data.map((article) => ({
      id: article.id,
      title: article.title,
      url: article.url,
      feedName: article.feedName,
      category: article.category,
      publishedAt: article.publishedAt,
      tinkeringIndex: article.tinkeringIndex,
      aiSummary: article.aiSummary,
      actionableTakeaway: article.actionableTakeaway,
      readingGuide: article.readingGuide,
      imageUrl: article.imageUrl,
      isInReadingList: article.isInReadingList,
      readStatus: article.readStatus,
    })),
    page: response.data.pagination.page,
    pageSize: response.data.pagination.page_size,
    totalCount: response.data.pagination.total_count,
    hasNextPage: response.data.pagination.has_next,
  };
}

/**
 * Fetch public recommended articles (for homepage live feed)
 *
 * @param limit - Number of articles to fetch (defaults to 3)
 * @returns Promise resolving to an array of Article items
 */
export async function fetchPublicRecommendedArticles(limit: number = 3): Promise<Article[]> {
  const response = await apiClient.get<{
    success: boolean;
    data: Array<{
      id: string;
      title: string;
      url: string;
      published_at: string | null;
      tinkering_index: number;
      ai_summary: string | null;
      actionable_takeaway?: string | null;
      feed_name: string;
      category: string;
      is_in_reading_list: boolean;
    }>;
  }>(`/api/articles/public/recommended?limit=${limit}`);

  return response.data.data.map((article) => ({
    id: article.id,
    title: article.title,
    url: article.url,
    feedName: article.feed_name,
    category: article.category,
    publishedAt: article.published_at,
    tinkeringIndex: article.tinkering_index,
    aiSummary: article.ai_summary,
    actionableTakeaway: article.actionable_takeaway,
    isInReadingList: article.is_in_reading_list,
  }));
}

/**
 * Fetch a single article by its ID
 *
 * @param id - Article ID (UUID)
 * @returns Promise resolving to the Article
 */
export async function fetchArticle(id: string): Promise<Article> {
  const response = await apiClient.get<{
    success: boolean;
    data: {
      id: string;
      title: string;
      url: string;
      imageUrl?: string | null;
      publishedAt: string | null;
      tinkeringIndex: number;
      aiSummary: string | null;
      actionableTakeaway?: string | null;
      readingGuide?: ReadingGuide | null;
      feedName: string;
      category: string;
      isInReadingList: boolean;
      readStatus?: string | null;
    };
  }>(`/api/articles/${id}`);

  const article = response.data.data;
  return {
    id: article.id,
    title: article.title,
    url: article.url,
    imageUrl: article.imageUrl,
    feedName: article.feedName,
    category: article.category,
    publishedAt: article.publishedAt,
    tinkeringIndex: article.tinkeringIndex,
    aiSummary: article.aiSummary,
    actionableTakeaway: article.actionableTakeaway,
    readingGuide: article.readingGuide,
    isInReadingList: article.isInReadingList,
    readStatus: article.readStatus,
  };
}

/** The AI's guide to an article. The first request for an article takes several seconds. */
export async function fetchReadingGuide(id: string): Promise<ReadingGuide> {
  const response = await apiClient.post<{ success: boolean; data: ReadingGuide }>(
    `/api/articles/${id}/guide`,
    null,
    { timeout: 90_000 }
  );
  return response.data.data;
}

/** The few new articles the user should know about today; `seen` were shown on an earlier day */
export async function fetchToday(seen: string[] = [], digest: string[] = []): Promise<TodayPicks> {
  const params = new URLSearchParams(seen.map((id) => ['seen', id]));
  digest.forEach((id) => params.append('digest', id));
  const response = await apiClient.get<{ success: boolean; data: TodayPicks }>(
    `/api/articles/today?${params}`
  );
  return response.data.data;
}
