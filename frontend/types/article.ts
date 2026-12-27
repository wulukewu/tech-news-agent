/**
 * Article type definitions
 *
 * Validates Requirements 10.3, 10.4:
 * - 10.3: EACH article card SHALL display: title, feed name, category, published date, tinkering index, and AI summary
 * - 10.4: THE page SHALL support pagination with "Load More" button or infinite scroll
 */

/** What the AI made of the full article */
export interface ReadingGuide {
  /** "partial" for long articles; "summary" when the page could not be read */
  basis: 'full' | 'partial' | 'summary';
  verdict: string;
  /** For somebody who has never heard of the subject */
  plain?: string | null;
  points: string[];
  /** The sentence of the article behind each point; missing in older guides */
  quotes?: string[];
  prerequisites: { term: string; meaning: string }[];
  audience: string | null;
  /** Heading of the section most worth reading in the original */
  section: string | null;
  section_reason: string | null;
  /** Page that was read along with a short post */
  linked_url?: string | null;
}

/**
 * Article interface representing a single article from an RSS feed
 */
export interface Article {
  /** Unique identifier for the article */
  id: string;
  /** Article title */
  title: string;
  /** Original article URL */
  url: string;
  /** Article thumbnail/cover image URL (optional) */
  imageUrl?: string | null;
  /** Name of the feed this article belongs to */
  feedName: string;
  /** Category classification (e.g., "AI", "Web Development") */
  category: string;
  /** ISO 8601 timestamp of when the article was published, or null if unknown */
  publishedAt: string | null;
  /** Tinkering index rating (1-5 scale) indicating article relevance/quality */
  tinkeringIndex: number;
  /** AI-generated summary of the article content, or null if not available */
  aiSummary: string | null;
  /** Actionable technical takeaway (1-second takeaway) */
  actionableTakeaway?: string | null;
  readingGuide?: ReadingGuide | null;
  /** Whether the article is already in the user's reading list */
  isInReadingList: boolean;
  /** Reading status from reading list: 'read' | 'unread' | null */
  readStatus?: string | null;
}

/**
 * Response from article list API with pagination metadata
 */
export interface ArticleListResponse {
  /** Array of articles for the current page */
  articles: Article[];
  /** Current page number (1-indexed) */
  page: number;
  /** Number of articles per page */
  pageSize: number;
  /** Total number of articles available */
  totalCount: number;
  /** Whether there are more articles to load */
  hasNextPage: boolean;
}

/**
 * Sort field options for articles
 */
export type SortField = 'date' | 'tinkering_index' | 'category';

/**
 * Sort order options
 */
export type SortOrder = 'asc' | 'desc';

/**
 * Filter options for article queries
 */
export interface ArticleFilters {
  /** Filter by categories (optional) - supports multiple categories */
  categories?: string[];
  /** Filter by single category (deprecated - use categories instead) */
  category?: string;
  /** Minimum tinkering index (1-5, optional) */
  minTinkeringIndex?: number;
  /** Maximum tinkering index (1-5, optional) */
  maxTinkeringIndex?: number;
  /** Sort field (optional) */
  sortBy?: SortField;
  /** Sort order (optional) */
  sortOrder?: SortOrder;
  /** Filter by start date (optional) */
  startDate?: Date;
  /** Filter by end date (optional) */
  endDate?: Date;
  /** Filter by sources (optional) - supports multiple sources */
  sources?: string[];
}

/** An article chosen for the user, with the reason when there is a personal one */
export interface TodayPick extends Article {
  reason: {
    kind:
      | 'stack'
      | 'goal'
      | 'saved'
      | 'security'
      | 'release'
      | 'interest'
      | 'background'
      | 'focus'
      | 'watch'
      | 'open_source'
      | 'topic'
      | 'feedback'
      | 'coverage'
      | 'explore';
    value: string;
    count: number | null;
  } | null;
}

export interface TodayPicks {
  articles: TodayPick[];
  /** New articles from the user's sources in the last `days` days */
  total: number;
  days: number;
}
