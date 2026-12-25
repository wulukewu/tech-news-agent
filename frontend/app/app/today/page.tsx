'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '@/app/app/articles/components/EmptyState';
import { ArticleCard } from '@/components/ArticleCard';
import { Page, PageHeader } from '@/components/layout';
import { ArticleFeedSkeleton } from '@/components/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { fetchToday } from '@/lib/api/articles';
import { articleKeys } from '@/lib/hooks/useArticles';
import { articleChatHref } from '@/lib/utils/article-chat';
import type { TodayPick } from '@/types/article';
import { TopicPicker } from './TopicPicker';

export default function TodayPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: articleKeys.today(),
    queryFn: fetchToday,
    staleTime: 5 * 60 * 1000,
  });

  const why = ({ reason, readingGuide }: TodayPick) => {
    if (reason?.kind === 'goal') return t('today.why-goal', { goal: reason.value });
    if (reason?.kind === 'saved') return t('today.why-saved', { count: reason.count ?? 0 });
    return readingGuide?.audience
      ? t('today.why-audience', { audience: readingGuide.audience })
      : undefined;
  };

  const picks = data?.articles ?? [];
  const rest = (data?.total ?? 0) - picks.length;

  return (
    <Page>
      <PageHeader
        title={t('today.title')}
        description={
          picks.length > 0 &&
          t(data?.days === 1 ? 'today.summary-day' : 'today.summary-days', {
            days: data?.days ?? 1,
            total: data?.total ?? 0,
            count: picks.length,
          })
        }
      />
      <TopicPicker />

      {isLoading ? (
        <ArticleFeedSkeleton />
      ) : isError ? (
        <EmptyState type="error" onRetry={() => void refetch()} />
      ) : picks.length === 0 ? (
        <section className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
          <div>
            <h2 className="mb-1 text-xl font-semibold">{t('today.empty-title')}</h2>
            <p className="max-w-md text-muted-foreground">{t('today.empty-desc')}</p>
          </div>
          <Button asChild variant="outline" className="h-11">
            <Link href="/app/articles">{t('today.browse')}</Link>
          </Button>
        </section>
      ) : (
        <>
          <ol
            aria-label={t('today.title')}
            className="grid grid-cols-1 gap-4 has-[[data-guide-open]]:items-start md:grid-cols-2 [&>*]:min-w-0"
          >
            {picks.map((article, index) => (
              <li
                key={article.id}
                // The first one, and a last one that would leave a gap beside it
                className={
                  index === 0 || (index === picks.length - 1 && index % 2 === 1)
                    ? 'md:col-span-2'
                    : undefined
                }
              >
                <ArticleCard
                  article={article}
                  layout={index === 0 ? 'banner' : 'mobile'}
                  note={why(article)}
                  showAnalysisButton
                  onAnalyze={() => router.push(articleChatHref(article))}
                />
              </li>
            ))}
          </ol>
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <p className="text-sm text-muted-foreground">{t('today.done')}</p>
            <Button asChild variant="outline" className="h-11">
              <Link href="/app/articles">
                {rest > 0 ? t('today.more', { count: rest }) : t('today.browse')}
              </Link>
            </Button>
          </div>
        </>
      )}
    </Page>
  );
}
