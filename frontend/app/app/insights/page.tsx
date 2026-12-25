'use client';

import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RefreshButton } from '@/components/ui/refresh-button';
import { useI18n } from '@/contexts/I18nContext';
import { tr } from '@/lib/i18n-utils';
import {
  generateWeeklyInsights,
  getInsightsById,
  getInsightsHistory,
  getInsightsJob,
  getLatestInsights,
  type InsightReport,
  type TrendItem,
  type ClusterItem,
} from '@/lib/api/weekly-insights';

const POLL_INTERVAL_MS = 20_000;
const HISTORY_PAGE_SIZE = 5;
const HISTORY_MAX = 50;
const DOMAINS = [
  'frontend',
  'backend',
  'devops',
  'ai_ml',
  'security',
  'mobile',
  'database',
  'cloud',
  'other',
];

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

function TrendIcon({ direction }: { direction: TrendItem['direction'] }) {
  const { t } = useI18n();
  if (direction === 'rising')
    return <TrendingUp className="h-4 w-4 text-success" aria-label={t('insights.rising')} />;
  if (direction === 'declining')
    return (
      <TrendingDown className="h-4 w-4 text-destructive" aria-label={t('insights.declining')} />
    );
  return <Minus className="h-4 w-4 text-muted-foreground" aria-label={t('insights.stable')} />;
}

// The stored executive_summary is written in one language at generation time,
// so the summary is composed here from the report data instead.
function SummaryCard({ report }: { report: InsightReport }) {
  const { t, locale } = useI18n();
  const formatDate = useFormatDate();
  const separator = locale === 'zh-TW' ? '、' : ', ';
  const themes = report.clusters.slice(0, 3).map((c) => topicName(c.name));
  const rising = report.trends
    .filter((trend) => trend.direction === 'rising')
    .slice(0, 3)
    .map((trend) => topicName(trend.name));

  return (
    <section className="rounded-xl border bg-card p-5 shadow-sm">
      <h2 className="text-lg font-semibold mb-2">{t('insights.executive-summary')}</h2>
      <div className="space-y-1 text-sm leading-relaxed">
        <p>{t('insights.summary-count', { count: report.article_count })}</p>
        {themes.length > 0 && (
          <p>{t('insights.summary-themes', { themes: themes.join(separator) })}</p>
        )}
        {rising.length > 0 && (
          <p>{t('insights.summary-trends', { trends: rising.join(separator) })}</p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {t('insights.period', {
            start: formatDate(report.period_start),
            end: formatDate(report.period_end),
          })}
        </span>
        <span>{t('insights.generated', { date: formatDate(report.created_at) })}</span>
      </div>
    </section>
  );
}

function TrendsSection({ trends }: { trends: TrendItem[] }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const max = Math.max(...trends.map((trend) => trend.current_count), 1);
  const sorted = [
    ...trends.filter((trend) => trend.direction === 'rising'),
    ...trends.filter((trend) => trend.direction !== 'rising'),
  ];
  const domainLabel = (domain: string) => {
    const first = domain.split('|')[0];
    return DOMAINS.includes(first) ? tr(t, `insights.domain.${first}`) : first;
  };

  return (
    <section aria-labelledby="trends-heading">
      <h2 id="trends-heading" className="text-lg font-semibold mb-3">
        {t('insights.trends-title')}
      </h2>
      <ul className="space-y-2">
        {sorted.slice(0, showAll ? sorted.length : 5).map((trend) => (
          <li key={trend.name} className="rounded-lg border bg-card px-4 py-3">
            <div className="flex items-center gap-3">
              <TrendIcon direction={trend.direction} />
              <span className="flex-1 min-w-0 truncate text-sm font-medium">
                {topicName(trend.name)}
              </span>
              <span className="text-xs text-muted-foreground shrink-0">
                {domainLabel(trend.domain)} ·{' '}
                {t('insights.mentions', { count: trend.current_count })}
              </span>
            </div>
            <div
              className="mt-2 h-2 w-full rounded-full bg-muted overflow-hidden"
              aria-hidden="true"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.round((trend.current_count / max) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {sorted.length > 5 && (
        <Button variant="ghost" className="mt-2 h-11 w-full" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t('insights.show-less') : t('insights.show-all', { count: sorted.length })}
        </Button>
      )}
    </section>
  );
}

function ClusterCard({ cluster }: { cluster: ClusterItem }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const Chevron = expanded ? ChevronUp : ChevronDown;

  return (
    <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-muted/40 transition-colors"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold break-words">{topicName(cluster.name)}</span>
          <span className="text-xs bg-primary/10 text-primary rounded-full px-2 py-0.5">
            {t('insights.articles-count', { count: cluster.article_count })}
          </span>
        </span>
        <Chevron className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>

      {expanded && (
        <div className="px-5 pb-4 space-y-3">
          {cluster.top_keywords.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cluster.top_keywords.map((keyword) => (
                <span
                  key={keyword}
                  className="text-xs bg-muted rounded-full px-2 py-0.5 text-muted-foreground"
                >
                  {keyword}
                </span>
              ))}
            </div>
          )}
          <ul>
            {cluster.top_articles.map((article) => (
              <li key={article.id}>
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-2 py-1 text-sm text-primary hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="line-clamp-2">{article.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function InsightsPage() {
  const { t } = useI18n();
  const formatDate = useFormatDate();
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
    <main id="main-content" className="container mx-auto px-4 py-6 max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('insights.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('insights.description')}</p>
        </div>
        <RefreshButton isLoading={pending} onClick={() => generate.mutate()} className="h-11">
          {pending ? t('insights.generating') : t('insights.generate')}
        </RefreshButton>
      </div>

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

      {selectedId && (
        <Button variant="outline" className="h-11" onClick={() => setSelectedId(null)}>
          {t('insights.back-to-latest')}
        </Button>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-muted animate-pulse" />
          ))}
        </div>
      ) : loadError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('insights.load-failed')}
        </p>
      ) : report ? (
        <div className="space-y-6">
          <SummaryCard report={report} />
          {report.trends.length > 0 && <TrendsSection trends={report.trends} />}
          {report.clusters.length > 0 && (
            <section aria-labelledby="clusters-heading">
              <h2 id="clusters-heading" className="text-lg font-semibold mb-3">
                {t('insights.clusters-title')}
              </h2>
              <div className="space-y-2">
                {report.clusters.map((cluster) => (
                  <ClusterCard key={`${report.id}-${cluster.name}`} cluster={cluster} />
                ))}
              </div>
            </section>
          )}
          {report.missed_articles.length > 0 && (
            <section aria-labelledby="missed-heading">
              <h2 id="missed-heading" className="text-lg font-semibold mb-3">
                {t('insights.missed-title')}
              </h2>
              <ul className="space-y-2">
                {report.missed_articles.map((article) => (
                  <li key={article.id} className="rounded-lg border bg-card px-4 py-2">
                    <a
                      href={article.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-11 items-center gap-2 text-sm text-primary hover:underline"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{article.title}</span>
                    </a>
                    {article.tinkering_index > 0 && (
                      <span className="text-xs text-muted-foreground block">
                        {t('insights.tinkering-index', { value: article.tinkering_index })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <div className="text-center py-12 text-muted-foreground">
          <p className="text-lg mb-2">{t('insights.no-report')}</p>
          <p className="text-sm">{t('insights.no-report-description')}</p>
        </div>
      )}

      {reports.length > 0 && (
        <section aria-labelledby="history-heading">
          <h2 id="history-heading" className="text-lg font-semibold mb-3">
            {t('insights.history-title')}
          </h2>
          <ul className="space-y-2">
            {reports.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === report?.id ? 'true' : undefined}
                  onClick={() => {
                    setSelectedId(item.id);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="w-full min-h-11 flex flex-wrap items-center justify-between gap-2 text-left rounded-lg border bg-card px-4 py-3 hover:bg-muted/40 transition-colors aria-[current]:border-primary"
                >
                  <span className="text-sm font-medium">
                    {formatDate(item.period_start)} – {formatDate(item.period_end)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t('insights.articles-count', { count: item.article_count })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {hasMore && (
            <Button
              variant="ghost"
              className="mt-2 h-11 w-full"
              onClick={() => setHistoryLimit((n) => n + HISTORY_PAGE_SIZE)}
            >
              {t('insights.load-more')}
            </Button>
          )}
        </section>
      )}
    </main>
  );
}
