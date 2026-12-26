'use client';

import { useEffect, useState } from 'react';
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
import { fetchStack } from '@/lib/api/stack';
import { articleKeys } from '@/lib/hooks/useArticles';
import { cn } from '@/lib/utils';
import { articleChatHref } from '@/lib/utils/article-chat';
import { markShown, seenBefore } from '@/lib/utils/seen-picks';
import type { TodayPick } from '@/types/article';
import { StackPanel, stackKey } from './StackPanel';
import { TopicPicker } from './TopicPicker';

const STACK_SKIPPED_KEY = 'stack-setup-skipped';

export default function TodayPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: articleKeys.today(),
    queryFn: () => fetchToday(seenBefore()),
    staleTime: 5 * 60 * 1000,
  });

  // One question at a time: what they run, then what they want to read about.
  const [stackSkipped, setStackSkipped] = useState(true);
  useEffect(() => setStackSkipped(localStorage.getItem(STACK_SKIPPED_KEY) === '1'), []);
  const { data: stack } = useQuery({ queryKey: stackKey, queryFn: fetchStack, enabled: false });
  const askingStack = !stackSkipped && stack?.length === 0;

  useEffect(() => {
    if (data) markShown(data.articles.map((article) => article.id));
  }, [data]);

  const why = ({ reason }: TodayPick) => {
    if (reason?.kind === 'stack') return t('today.why-stack', { name: reason.value });
    if (reason?.kind === 'goal') return t('today.why-goal', { goal: reason.value });
    if (reason?.kind === 'saved') return t('today.why-saved', { count: reason.count ?? 0 });
    return reason ? t(`today.why-${reason.kind}`) : undefined;
  };

  const picks = data?.articles ?? [];
  const rest = (data?.total ?? 0) - picks.length;
  const split = picks.length >= 3;

  return (
    <Page className="space-y-4 lg:py-1">
      <PageHeader
        title={t('today.title')}
        description={
          picks.length > 0 &&
          t('today.summary-days', {
            days: data?.days ?? 0,
            total: data?.total ?? 0,
            count: picks.length,
          })
        }
      />
      <StackPanel
        onSkip={
          stackSkipped
            ? undefined
            : () => {
                localStorage.setItem(STACK_SKIPPED_KEY, '1');
                setStackSkipped(true);
              }
        }
      />
      {stack && !askingStack && <TopicPicker />}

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
          <h2 className="sr-only">{t('today.articles-title')}</h2>
          <ol
            aria-label={t('today.title')}
            className={cn(
              'grid grid-cols-1 gap-4 has-[[data-guide-open]]:items-start md:grid-cols-2 [&>*]:min-w-0',
              split && 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]',
              // Only the last row beside the lead absorbs extra guide height.
              split &&
                (picks.length === 3 ? 'lg:grid-rows-[auto_1fr]' : 'lg:grid-rows-[auto_auto_1fr]')
            )}
          >
            {picks.map((article, index) => (
              <li
                key={article.id}
                className={cn(
                  (index === 0 || (index === picks.length - 1 && index % 2 === 1)) &&
                    'md:col-span-2',
                  split && index === 0 && 'lg:col-span-1',
                  split && index === 0 && (picks.length === 3 ? 'lg:row-span-2' : 'lg:row-span-3'),
                  split && index > 0 && index < 4 && 'lg:col-span-1 lg:self-start',
                  index === 4 && 'lg:col-span-2'
                )}
              >
                <ArticleCard
                  article={article}
                  layout={index === 0 ? 'banner' : 'pick'}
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
