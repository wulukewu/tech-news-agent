'use client';

import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { ArticleCard } from '@/components/ArticleCard';
import { ArticleFeedSkeleton } from '@/components/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { useDismissRecommendation, useRecommendations } from '../hooks/useRecommendations';

export function RecommendationsPanel({ onAnalyze }: { onAnalyze: (articleId: string) => void }) {
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useRecommendations();
  const dismiss = useDismissRecommendation();

  if (isLoading) return <ArticleFeedSkeleton />;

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

  if (isError || !data) {
    return message(
      t('recommendations.loading-error'),
      t('articles-page.error-desc'),
      <Button onClick={() => void refetch()}>{t('buttons.retry')}</Button>
    );
  }

  if (!data.hasSufficientData) {
    return message(
      t('recommendations.need-ratings-title'),
      t('recommendations.need-ratings-desc', {
        required: data.minRatingsRequired,
        count: data.userRatingCount,
      }),
      <Button asChild>
        <Link href="/app/reading-list?status=all">{t('recommendations.go-to-rate')}</Link>
      </Button>
    );
  }

  if (data.recommendations.length === 0) {
    return message(
      t('recommendations.no-recommendations'),
      t('recommendations.rate-more-articles'),
      <Button asChild variant="outline">
        <Link href="/app/reading-list?status=all">{t('recommendations.go-to-rate')}</Link>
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
