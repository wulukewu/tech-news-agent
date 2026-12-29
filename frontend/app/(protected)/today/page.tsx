'use client';

import { Suspense, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { EmptyState } from '../articles/components/EmptyState';
import { ArticleCard } from '@/components/ArticleCard';
import { Page, PageHeader } from '@/components/layout';
import { ArticleFeedSkeleton } from '@/components/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/contexts/I18nContext';
import { useUser } from '@/contexts/UserContext';
import { fetchToday } from '@/lib/api/articles';
import { fetchStack } from '@/lib/api/stack';
import { articleKeys } from '@/lib/hooks/useArticles';
import { useDiscovery } from '@/lib/hooks/useDiscovery';
import { cn } from '@/lib/utils';
import { articleChatHref } from '@/lib/utils/article-chat';
import { markShown, seenBefore } from '@/lib/utils/seen-picks';
import type { Topic } from '@/lib/utils/topics';
import type { TodayPick } from '@/types/article';
import { DiscoveryPanel } from './DiscoveryPanel';
import { PickFeedback } from './PickFeedback';
import { StackPanel, stackKeyFor } from './StackPanel';
import { TopicPicker } from './TopicPicker';

function TodayContent({ userId }: { userId: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const digest = useSearchParams().getAll('digest');
  const fromDiscord = digest.length > 0;
  const discovery = useDiscovery();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: [...articleKeys.today(), userId, digest],
    queryFn: () => (fromDiscord ? fetchToday([], digest) : fetchToday(seenBefore(userId))),
    // An instruction in chat or Discord can change the next visit.
    refetchOnMount: 'always',
  });

  const { data: stack, isLoading: loadingStack } = useQuery({
    queryKey: stackKeyFor(userId),
    queryFn: fetchStack,
    enabled: !fromDiscord,
    staleTime: 30 * 60 * 1000,
  });

  useEffect(() => {
    if (!fromDiscord && data)
      markShown(
        userId,
        data.articles.map((article) => article.id)
      );
  }, [data, fromDiscord, userId]);

  const why = ({ reason }: TodayPick) => {
    if (reason?.kind === 'stack') return t('today.why-stack', { name: reason.value });
    if (reason?.kind === 'goal') return t('today.why-goal', { goal: reason.value });
    if (reason?.kind === 'saved') return t('today.why-saved', { count: reason.count ?? 0 });
    if (reason?.kind === 'topic')
      return t('today.why-topic', { name: t(`today.topic-${reason.value as Topic}`) });
    return reason
      ? t(`today.why-${reason.kind}`, { name: reason.value, count: reason.count ?? 0 })
      : undefined;
  };

  const picks = data?.articles ?? [];
  const split = picks.length >= 3;
  // 警訊和復原按鈕置頂。一般狀態與初始設定放在頭條下方，避免擠掉首篇文章。
  const stackFirst =
    stack?.some((item) => item.alerts.length > 0) || (!isLoading && (isError || !picks.length));
  const stackPanel =
    !fromDiscord &&
    (loadingStack ? (
      <Skeleton aria-hidden="true" className="h-11" />
    ) : (
      stack && <StackPanel userId={userId} items={stack} />
    ));

  return (
    <Page className="space-y-4 lg:py-1">
      <div className="space-y-1">
        <PageHeader
          title={t(fromDiscord ? 'discovery.digest' : 'today.title')}
          actions={
            <DiscoveryPanel
              profile={discovery.data}
              failed={discovery.isError}
              retry={() => void discovery.refetch()}
            />
          }
          back={fromDiscord ? { href: '/today', label: t('today.title') } : undefined}
          description={fromDiscord ? t('discovery.digest-hint') : undefined}
        />
        {!fromDiscord && isLoading && <Skeleton aria-hidden="true" className="h-5 w-64" />}
        {!fromDiscord && picks.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('today.summary-days', {
              days: data?.days ?? 0,
              total: data?.total ?? 0,
              count: picks.length,
            })}
          </p>
        )}
      </div>
      {stackFirst && stackPanel}

      {isLoading ? (
        <ArticleFeedSkeleton />
      ) : isError ? (
        <EmptyState type="error" onRetry={() => void refetch()} />
      ) : picks.length === 0 ? (
        <section className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center">
          <div>
            <h2 className="mb-1 text-xl font-semibold">
              {t(fromDiscord ? 'discovery.digest-empty' : 'today.empty-title')}
            </h2>
            <p className="max-w-md text-muted-foreground">
              {t(fromDiscord ? 'discovery.digest-missing' : 'today.empty-desc')}
            </p>
          </div>
          <Button asChild variant="outline" className="h-11">
            <Link href="/articles">{t('today.browse')}</Link>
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
                  index === 0 &&
                    !stackFirst &&
                    stackPanel &&
                    'grid grid-cols-1 grid-rows-[1fr_auto] gap-1',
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
                  feedback={
                    !discovery.isError &&
                    discovery.data && (
                      <PickFeedback
                        article={article}
                        current={
                          discovery.data.feedback.find((item) => item.article_id === article.id)
                            ?.reaction
                        }
                        learning={discovery.data.learning_enabled}
                      />
                    )
                  }
                  showAnalysisButton
                  onAnalyze={() => router.push(articleChatHref(article))}
                />
                {index === 0 && !stackFirst && stackPanel}
              </li>
            ))}
          </ol>
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            {!fromDiscord && <p className="text-sm text-muted-foreground">{t('today.done')}</p>}
            <Button asChild variant="outline" className="h-11">
              <Link href="/articles">{t('today.browse')}</Link>
            </Button>
          </div>
        </>
      )}
      {!fromDiscord && stack && discovery.data?.memories.length === 0 && <TopicPicker />}
    </Page>
  );
}

export default function TodayPage() {
  const { user, loading, refreshUser } = useUser();
  if (!user && !loading) {
    return <EmptyState type="error" onRetry={() => void refreshUser()} />;
  }
  return (
    <Suspense fallback={<ArticleFeedSkeleton />}>
      {user ? <TodayContent key={user.id} userId={user.id} /> : <ArticleFeedSkeleton />}
    </Suspense>
  );
}
