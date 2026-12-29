'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import { ArticleGrid } from '@/components/ArticleGrid';
import { CategoryFilter } from '@/components/CategoryFilter';
import { Page, PageHeader } from '@/components/layout';
import { ArticleFeedSkeleton } from '@/components/LoadingSkeleton';
import { SearchBar } from '@/components/SearchBar';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/contexts/I18nContext';
import { RecommendationsPanel } from '@/features/recommendations/components/RecommendationsPanel';
import { useArticleFeed, useCategories } from '@/lib/hooks/useArticles';
import { useFeeds } from '@/lib/hooks/useFeeds';
import { useInfiniteScroll } from '@/lib/hooks/useInfiniteScroll';
import { cn } from '@/lib/utils';
import { articleChatHref } from '@/lib/utils/article-chat';
import { useScrollRestoration } from '@/lib/hooks/useScrollRestoration';
import { DepthSelector } from './components/DepthSelector';
import { EmptyState } from './components/EmptyState';
import { SortSelector } from './components/SortSelector';
import { ViewModeSelector } from './components/ViewModeSelector';
import { useArticleFilters, type ArticleTab } from './hooks/useArticleFilters';

function ArticlesContent() {
  const router = useRouter();
  const { t } = useI18n();
  const { filters, update } = useArticleFilters();
  const [showFilters, setShowFilters] = useState(false);
  const { data: categories = [], isLoading: loadingCategories } = useCategories();
  const feed = useArticleFeed({
    categories: filters.categories,
    search: filters.search,
    minTinkering: filters.depth || undefined,
    sort: filters.sort,
  });

  useScrollRestoration('dashboard');

  const articles = useMemo(() => {
    // A new article arriving between two page loads shifts the pages by one
    const byId = new Map(
      feed.data?.pages.flatMap((page) => page.articles).map((article) => [article.id, article])
    );
    return [...byId.values()];
  }, [feed.data]);
  const total = feed.data?.pages[0]?.totalCount ?? 0;
  const isFiltered = !!(filters.search || filters.depth || filters.categories.length);

  // Only needed to explain why the list is empty
  const isEmpty = feed.isSuccess && articles.length === 0 && !isFiltered;
  const feeds = useFeeds(isEmpty);

  const sentinelRef = useInfiniteScroll({
    onLoadMore: () => void feed.fetchNextPage(),
    hasMore: !!feed.hasNextPage && !feed.isFetchNextPageError,
    loading: feed.isFetchingNextPage,
  });

  const handleAnalyze = (articleId: string) => {
    const article = articles.find((item) => item.id === articleId);
    router.push(articleChatHref(article ?? { id: articleId, title: '' }));
  };

  const renderList = () => {
    if (feed.isError && articles.length === 0) {
      return <EmptyState type="error" onRetry={() => void feed.refetch()} />;
    }
    if (feed.isLoading || (isEmpty && feeds.isLoading)) return <ArticleFeedSkeleton />;
    if (articles.length === 0) {
      if (isFiltered) {
        return (
          <EmptyState
            type="filtered"
            onClear={() => update({ search: '', depth: 0, categories: [] })}
          />
        );
      }
      const subscribed = feeds.data?.filter((item) => item.is_subscribed) ?? [];
      if (feeds.isSuccess && subscribed.length === 0) {
        return <EmptyState type="no-subscriptions" />;
      }
      const lastFetched = subscribed
        .map((item) => item.last_updated)
        .filter((time): time is string => !!time)
        .sort()
        .pop();
      return (
        <EmptyState
          type="no-articles"
          subscribed={subscribed.length}
          lastFetched={lastFetched ?? null}
        />
      );
    }

    return (
      <>
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground" role="status">
            {t('articles-page.total', { count: total })}
          </p>
          <div className="lg:hidden">
            <ViewModeSelector value={filters.view} onChange={(view) => update({ view })} />
          </div>
        </div>
        <ArticleGrid
          articles={articles}
          viewMode={filters.view}
          featureFirst={!isFiltered}
          showAnalysisButton
          onAnalyze={handleAnalyze}
        />
        {feed.hasNextPage && (
          <div ref={sentinelRef} className="flex justify-center py-8">
            <Button
              variant="outline"
              className="h-11"
              onClick={() => void feed.fetchNextPage()}
              disabled={feed.isFetchingNextPage}
            >
              {feed.isFetchingNextPage
                ? t('articles-page.loading-more-sr')
                : t('articles-page.load-more')}
            </Button>
          </div>
        )}
        {!feed.hasNextPage && (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {t('articles-page.no-more-articles')}
          </p>
        )}
      </>
    );
  };

  return (
    <Page>
      <Tabs
        value={filters.tab}
        onValueChange={(tab) => update({ tab: tab as ArticleTab })}
        className="space-y-4"
      >
        <PageHeader
          title={t('pages.articles.title')}
          actions={
            <TabsList className="grid h-auto w-60 max-w-full grid-cols-2">
              <TabsTrigger value="all" className="min-h-[40px]">
                {t('ui.all')}
              </TabsTrigger>
              <TabsTrigger value="recommended" className="min-h-[40px]">
                {t('ui.recommended')}
              </TabsTrigger>
            </TabsList>
          }
        />

        <TabsContent value="all" className="space-y-4">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:rounded-2xl lg:border lg:bg-card lg:p-3">
            <div className="flex gap-2 lg:flex-1">
              <SearchBar value={filters.search} onSearch={(search) => update({ search })} />
              <Button
                variant="outline"
                size="icon"
                className={cn('h-11 w-11 shrink-0 lg:hidden', filters.depth > 0 && 'text-primary')}
                aria-label={t('articles-page.filters')}
                aria-expanded={showFilters}
                onClick={() => setShowFilters((v) => !v)}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <div
              className={cn(
                'flex-wrap items-center gap-2 lg:flex',
                showFilters ? 'flex' : 'hidden'
              )}
            >
              <DepthSelector value={filters.depth} onChange={(depth) => update({ depth })} />
              <SortSelector value={filters.sort} onChange={(sort) => update({ sort })} />
              <div className="hidden lg:block">
                <ViewModeSelector value={filters.view} onChange={(view) => update({ view })} />
              </div>
            </div>
          </div>
          <CategoryFilter
            categories={categories}
            selectedCategories={filters.categories}
            onToggleCategory={(category) =>
              update({
                categories: filters.categories.includes(category)
                  ? filters.categories.filter((item) => item !== category)
                  : [...filters.categories, category],
              })
            }
            onClearAll={() => update({ categories: [] })}
            loading={loadingCategories}
          />
          <section aria-busy={feed.isPlaceholderData}>{renderList()}</section>
        </TabsContent>

        <TabsContent value="recommended">
          <RecommendationsPanel onAnalyze={handleAnalyze} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

export default function ArticlesPage() {
  return (
    <Suspense fallback={<ArticleFeedSkeleton />}>
      <ArticlesContent />
    </Suspense>
  );
}
