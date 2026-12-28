// Shared types for ChatShell components
export interface ArticleSummary {
  article_id: string;
  title: string;
  summary: string;
  url: string;
  relevance_score: number;
  reading_time: number;
  key_insights: string[];
  published_at: string | null;
  category: string;
}

export interface QAResponse {
  query: string;
  articles: ArticleSummary[];
  insights: string[];
  recommendations: string[];
  conversation_id: string;
  response_time: number;
  intent?: 'question' | 'preference' | 'other';
  /** Grounded synthesis output; [n] cites articles[n-1]. Optional on older records. */
  answer?: string | null;
  /** How the articles were found. */
  search_mode?: 'vector' | 'keyword' | 'recent' | 'title' | 'previous' | 'subject' | 'stack' | null;
}

/** Why a question got no answer; `retryMinutes` when the AI quota is used up. */
export interface SendFailure {
  retryMinutes?: number;
}

export const EXAMPLE_QUERY_KEYS = [
  'chat.example-stack',
  'chat.example-ai',
  'chat.example-typescript',
  'chat.example-containers',
] as const;

export const ARTICLE_QUERY_KEYS = [
  'chat.article-ask-points',
  'chat.article-ask-before',
  'chat.article-ask-me',
  'chat.article-ask-limits',
] as const;
