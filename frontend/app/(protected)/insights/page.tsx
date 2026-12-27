'use client';

import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  Loader2,
  Minus,
} from 'lucide-react';
import { Page, PageHeader, ROW_LIST, SectionTitle } from '@/components/layout';
import { TechDepth } from '@/components/TechDepth';
import { Button } from '@/components/ui/button';
import { RefreshButton } from '@/components/ui/refresh-button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
import { tr } from '@/lib/i18n-utils';
import {
  generateWeeklyInsights,
  getInsightsById,
  getInsightsHistory,
  getInsightsJob,
  getLatestInsights,
  type InsightReport,
  type ClusterItem,
} from '@/lib/api/weekly-insights';

const POLL_INTERVAL_MS = 20_000;
const TOPICS_SHOWN = 10;
const HISTORY_PAGE_SIZE = 5;
const HISTORY_MAX = 50;
const ACRONYMS = new Set([
  'ai',
  'ml',
  'llm',
  'llms',
  'api',
  'aws',
  'css',
  'sql',
  'ui',
  'ux',
  'gpu',
  'rag',
  'nlp',
]);

// Topics are stored title-cased, which turns "AI_ML" into "Ai_Ml".
function topicName(name: string): string {
  return name
    .replace(/_/g, ' ')
    .split(' ')
    .map((word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word))
    .join(' ');
}

function useFormatDate() {
  const { locale } = useI18n();
  return (iso: string, pattern = 'PP') =>
    format(new Date(iso), pattern, { locale: locale === 'zh-TW' ? zhTW : enUS });
}

interface Topic {
  name: string;
  count: number;
  change: number;
  cluster?: ClusterItem;
}

// The clusters are the largest trends again, with example articles attached.
function mergeTopics(report: InsightReport): Topic[] {
  const clusters = new Map(report.clusters.map((c) => [c.name.toLowerCase(), c]));
  const topics: Topic[] = report.trends.map((trend) => ({
    name: topicName(trend.name),
    count: trend.current_count,
    change: trend.current_count - trend.previous_count,
    cluster: clusters.get(trend.name.toLowerCase()),
  }));
  return topics.sort((a, b) => b.count - a.count);
}

// The stored executive_summary is written in one language at generation time,
// so the summary is composed here from the report data instead.
function Headline({ report }: { report: InsightReport }) {
  const { t, locale } = useI18n();
  const formatDate = useFormatDate();
  const themes = report.clusters
    .slice(0, 3)
    .map((c) => topicName(c.name))
    .join(locale === 'zh-TW' ? '、' : ', ');

  return (
    <section>
      <h2 className="max-w-[32ch] text-2xl font-extrabold leading-snug lg:text-3xl lg:leading-snug">
        {themes
          ? t('insights.headline', { count: report.article_count, themes })
          : t('insights.headline-plain', { count: report.article_count })}
      </h2>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>
          {t('insights.period', {
            start: formatDate(report.period_start),
            end: formatDate(report.period_end),
          })}
        </span>
        <span>{t('insights.generated', { date: formatDate(report.created_at) })}</span>
      </p>
    </section>
  );
}

function Change({ value }: { value: number }) {
  const { t } = useI18n();
  const Icon = value > 0 ? ArrowUp : value < 0 ? ArrowDown : Minus;
  const label = tr(t, `insights.${value > 0 ? 'rising' : value < 0 ? 'declining' : 'stable'}`);
  return (
    <span
      className={cn(
        'flex w-16 shrink-0 items-center justify-end gap-1 text-xs tabular-nums',
        value > 0 ? 'font-semibold text-success' : 'text-muted-foreground'
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-label={label} />
      {value !== 0 && Math.abs(value)}
    </span>
  );
}

function TopicRow({ topic, max }: { topic: Topic; max: number }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { cluster } = topic;

  const row = (
    <>
      <span className="col-span-2 min-w-0 break-words text-sm font-semibold sm:col-span-1">
        {topic.name}
      </span>
      <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-signal-gradient"
          style={{ width: `${Math.max(2, (topic.count / max) * 100)}%` }}
        />
      </span>
      <span className="flex items-center justify-end gap-1">
        <span className="text-sm font-semibold tabular-nums">
          {t('insights.mentions', { count: topic.count })}
        </span>
        <Change value={topic.change} />
        <ChevronDown
          className={cn(
            'h-4 w-4 text-muted-foreground transition-transform',
            expanded && 'rotate-180',
            !cluster && 'invisible'
          )}
          aria-hidden="true"
        />
      </span>
    </>
  );
  const layout =
    'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 px-4 py-3.5 text-left sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] sm:px-5';

  if (!cluster) return <li className={layout}>{row}</li>;

  return (
    <li>
      <button
        type="button"
        className={cn(
          layout,
          'transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
        )}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        {row}
      </button>
      {expanded && (
        <div className="space-y-2 px-4 pb-4 sm:px-5 sm:pl-[calc(13rem+2.5rem)]">
          <ul>
            {cluster.top_articles.map((article) => (
              <li key={article.id}>
                <ArticleLink {...article} />
              </li>
            ))}
          </ul>
          {cluster.top_keywords.length > 0 && (
            <p className="text-xs text-muted-foreground">{cluster.top_keywords.join(' · ')}</p>
          )}
        </div>
      )}
    </li>
  );
}

function ArticleLink({ url, title }: { url: string; title: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center gap-2 py-1 text-sm hover:text-primary hover:underline"
    >
      <span className="min-w-0 break-words">{title}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

function TopicsSection({ report }: { report: InsightReport }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const topics = mergeTopics(report);
  const max = Math.max(...topics.map((topic) => topic.count), 1);
  if (topics.length === 0) return null;

  return (
    <section aria-labelledby="topics-heading">
      <h2 id="topics-heading" className="text-base font-bold">
        {t('insights.topics-title')}
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">{t('insights.topics-hint')}</p>
      <ul className={ROW_LIST}>
        {topics.slice(0, showAll ? topics.length : TOPICS_SHOWN).map((topic) => (
          <TopicRow key={topic.name} topic={topic} max={max} />
        ))}
      </ul>
      {topics.length > TOPICS_SHOWN && (
        <Button variant="ghost" className="mt-2 h-11" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t('insights.show-less') : t('insights.show-all', { count: topics.length })}
        </Button>
      )}
    </section>
  );
}

export default function InsightsPage() {
  const { t, locale } = useI18n();
  const formatDate = useFormatDate();
  const shortDate = locale === 'zh-TW' ? 'M月d日' : 'MMM d';
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);

  const latest = useQuery({ queryKey: ['insights', 'latest'], queryFn: getLatestInsights });
  const history = useQuery({
    queryKey: ['insights', 'history', historyLimit],
    queryFn: () => getInsightsHistory(1, historyLimit),
    placeholderData: keepPreviousData,
  });
  const selected = useQuery({
    queryKey: ['insights', 'report', selectedId],
    queryFn: () => getInsightsById(selectedId!),
    enabled: !!selectedId,
  });
  const job = useQuery({
    queryKey: ['insights', 'job'],
    queryFn: getInsightsJob,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? POLL_INTERVAL_MS : false),
  });

  const generate = useMutation({
    mutationFn: () => generateWeeklyInsights(),
    onSuccess: (data) => queryClient.setQueryData(['insights', 'job'], data),
  });

  const status = job.data?.status;
  const previousStatus = useRef(status);
  useEffect(() => {
    if (previousStatus.current === 'pending' && status === 'completed') {
      setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ['insights', 'latest'] });
      queryClient.invalidateQueries({ queryKey: ['insights', 'history'] });
    }
    previousStatus.current = status;
  }, [status, queryClient]);

  const pending = status === 'pending' || generate.isPending;
  const failed = !pending && (generate.isError || status === 'failed');
  const emptyResult = !pending && status === 'completed' && job.data?.article_count === 0;

  const shown = selectedId ? selected.data : latest.data;
  const report = shown && shown.article_count > 0 ? shown : null;
  const loading = selectedId ? selected.isLoading : latest.isLoading;
  const loadError = selectedId ? selected.isError : latest.isError;
  const reports = (history.data?.reports ?? []).filter((item) => item.article_count > 0);
  const hasMore = history.data?.reports.length === historyLimit && historyLimit < HISTORY_MAX;

  return (
    <Page>
      <PageHeader
        title={t('insights.title')}
        description={t('insights.description')}
        actions={
          <RefreshButton isLoading={pending} onClick={() => generate.mutate()} className="h-11">
            {pending ? t('insights.generating') : t('insights.generate')}
          </RefreshButton>
        }
      />

      <div aria-live="polite">
        {pending && (
          <div className="flex gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            <div>
              <p className="text-sm font-medium">{t('insights.pending-title')}</p>
              <p className="text-sm text-muted-foreground">{t('insights.pending-description')}</p>
              {job.data?.status === 'pending' && (
                <p className="text-xs text-muted-foreground mt-1">
                  {t('insights.started-at', { time: formatDate(job.data.created_at, 'p') })}
                </p>
              )}
            </div>
          </div>
        )}
        {failed && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 p-4">
            <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            <p className="flex-1 min-w-[12rem] text-sm">{t('insights.generate-failed')}</p>
            <Button variant="outline" className="h-11" onClick={() => generate.mutate()}>
              {t('insights.retry')}
            </Button>
          </div>
        )}
        {emptyResult && (
          <p className="rounded-xl border bg-muted/40 p-4 text-sm">{t('insights.empty-result')}</p>
        )}
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 space-y-8">
          {loading ? (
            <div className="space-y-4">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-96 rounded-xl" />
            </div>
          ) : loadError ? (
            <p role="alert" className="text-sm text-destructive">
              {t('insights.load-failed')}
            </p>
          ) : report ? (
            <>
              <Headline report={report} />
              <TopicsSection key={report.id} report={report} />
              {report.missed_articles.length > 0 && (
                <section aria-labelledby="missed-heading">
                  <SectionTitle id="missed-heading">{t('insights.missed-title')}</SectionTitle>
                  <ul className={ROW_LIST}>
                    {report.missed_articles.map((article) => (
                      <li key={article.id} className="px-4 py-2 sm:px-5">
                        <ArticleLink {...article} />
                        {article.tinkering_index > 0 && (
                          <TechDepth index={article.tinkering_index} />
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-dashed px-4 py-16 text-center">
              <p className="font-medium">{t('insights.no-report')}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('insights.no-report-description')}
              </p>
            </div>
          )}
        </div>

        {reports.length > 0 && (
          <aside aria-labelledby="history-heading">
            <SectionTitle id="history-heading">{t('insights.history-title')}</SectionTitle>
            <ul className="space-y-1">
              {reports.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === report?.id ? 'true' : undefined}
                    onClick={() => {
                      setSelectedId(item.id);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-accent aria-[current]:text-foreground"
                  >
                    <span className="block font-medium">
                      {formatDate(item.period_start, shortDate)} –{' '}
                      {formatDate(item.period_end, shortDate)}
                    </span>
                    <span className="block text-xs">
                      {t('insights.articles-count', { count: item.article_count })} ·{' '}
                      {t('insights.generated', {
                        date: formatDate(item.created_at, `${shortDate} p`),
                      })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {hasMore && (
              <Button
                variant="ghost"
                className="mt-1 h-11 px-3"
                onClick={() => setHistoryLimit((n) => n + HISTORY_PAGE_SIZE)}
              >
                {t('insights.load-more')}
              </Button>
            )}
          </aside>
        )}
      </div>
    </Page>
  );
}
