'use client';

import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { ArticleCard } from '@/components/ArticleCard';
import { ArticleFeedSkeleton } from '@/components/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { useReadingList } from '@/lib/hooks/useReadingList';
import { useDismissRecommendation, useRecommendations } from '../hooks/useRecommendations';

export function RecommendationsPanel({ onAnalyze }: { onAnalyze: (articleId: string) => void }) {
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useRecommendations();
  const dismiss = useDismissRecommendation();
  // 零評分也可能已經有收藏。
  const checkSaved = !!data && !data.hasSufficientData && data.userRatingCount === 0;
  const saved = useReadingList(1, 1, undefined, checkSaved);

  if (isLoading || (checkSaved && saved.isLoading)) return <ArticleFeedSkeleton />;

  const message = (title: string, description: string, action: React.ReactNode) => (
    <section className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
      <Sparkles className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
      <div>
        <h2 className="mb-1 text-xl font-semibold">{title}</h2>
        <p className="max-w-md text-muted-foreground">{description}</p>
      </div>
      {action}
    </section>
  );

  if (isError || !data || (checkSaved && saved.isError)) {
    return message(
      t('recommendations.loading-error'),
      t('articles-page.error-desc'),
      <Button onClick={() => void (checkSaved && saved.isError ? saved.refetch() : refetch())}>
        {t('buttons.retry')}
      </Button>
    );
  }

  if (!data.hasSufficientData) {
    if (checkSaved && saved.data?.totalCount === 0) {
      return message(
        t('recommendations.save-first-title'),
        t('recommendations.save-first-desc', { required: data.minRatingsRequired }),
        <Button asChild className="min-h-11">
          <Link href="/articles">{t('reading-list-page.browse-articles')}</Link>
        </Button>
      );
    }
    return message(
      t('recommendations.need-ratings-title'),
      t('recommendations.need-ratings-desc', {
        required: data.minRatingsRequired,
        count: data.userRatingCount,
      }),
      <Button asChild>
        <Link href="/reading-list?status=all">{t('recommendations.go-to-rate')}</Link>
      </Button>
    );
  }

  if (data.recommendations.length === 0) {
    return message(
      t('recommendations.no-recommendations'),
      t('recommendations.rate-more-articles'),
      <Button asChild variant="outline">
        <Link href="/reading-list?status=all">{t('recommendations.go-to-rate')}</Link>
      </Button>
    );
  }

  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">
        {t('recommendations.description-with-count', { count: data.recommendations.length })}
      </p>
      {dismiss.isError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {t('recommendations.operation-failed')}
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
        {data.recommendations.map((recommendation) => (
          <ArticleCard
            key={recommendation.id}
            article={recommendation.article}
            note={recommendation.reason}
            showAnalysisButton
            onAnalyze={onAnalyze}
            onDismiss={() => dismiss.mutate({ recommendationId: recommendation.id })}
          />
        ))}
      </div>
    </>
  );
}
