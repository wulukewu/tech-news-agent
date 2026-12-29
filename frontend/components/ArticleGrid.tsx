'use client';

import { ArticleCard } from '@/components/ArticleCard';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
import type { Article } from '@/types/article';

interface ArticleGridProps {
  articles: Article[];
  /** Show analysis button on cards */
  showAnalysisButton?: boolean;
  /** Show reading list button on cards */
  showReadingListButton?: boolean;
  /** Callback when analysis is requested */
  onAnalyze?: (articleId: string) => void;
  /** Callback when article is added to reading list */
  onAddToReadingList?: (articleId: string) => void;
  /** View mode for articles display */
  viewMode?: 'card' | 'list' | 'compact';
  /** Show the first article as the top story (card view only) */
  featureFirst?: boolean;
}

const GRID_CLASSES = {
  // An open guide makes its card tall; the others in the row keep their own height.
  card: 'grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 has-[[data-guide-open]]:items-start [&>*]:min-w-0',
  list: 'flex flex-col gap-4',
  compact: 'divide-y overflow-hidden rounded-2xl border bg-card',
};

const CARD_LAYOUTS = { card: 'mobile', list: 'desktop', compact: 'compact' } as const;

export function ArticleGrid({
  articles,
  viewMode = 'card',
  featureFirst = false,
  ...cardProps
}: ArticleGridProps) {
  const { t } = useI18n();
  const hasLead = featureFirst && viewMode === 'card' && articles.length > 0;

  return (
    <div
      className={cn(
        GRID_CLASSES[viewMode],
        // Keep the first side card at its natural height when the lead spans two rows.
        hasLead && 'lg:grid-rows-[auto_1fr]'
      )}
      role="list"
      aria-label={t('articles-page.article-list-aria')}
    >
      {articles.map((article, index) => {
        const isLead = hasLead && index === 0;
        return (
          <div
            key={article.id}
            role="listitem"
            className={cn(
              isLead && 'self-start md:col-span-2 lg:row-span-2',
              hasLead && index === 2 && 'lg:self-start'
            )}
          >
            <ArticleCard
              {...cardProps}
              article={article}
              position={viewMode === 'compact' ? index + 1 : undefined}
              layout={isLead ? 'lead' : CARD_LAYOUTS[viewMode]}
            />
          </div>
        );
      })}
    </div>
  );
}
