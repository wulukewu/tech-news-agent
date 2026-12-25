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
  /** Which search backend produced articles: 'vector' | 'keyword'. */
  search_mode?: 'vector' | 'keyword' | null;
}

export const EXAMPLE_QUERY_KEYS = [
  'chat.example-ai',
  'chat.example-system-design',
  'chat.example-typescript',
  'chat.example-containers',
] as const;
