'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/contexts/AuthContext';
import { useI18n } from '@/contexts/I18nContext';
import { AddCustomFeedDialog } from '@/features/subscriptions/components/AddCustomFeedDialog';
import { OPMLImportExport } from '@/features/subscriptions/components/OPMLImportExport';
import type { OPMLOutline } from '@/features/subscriptions/utils/opml';
import {
  addCustomFeed,
  batchSubscribe,
  batchUnsubscribe,
  deleteFeed,
  fetchFeeds,
  previewFeed,
  toggleSubscription,
  updateFeedNotificationPreference,
} from '@/lib/api/feeds';
import { articleKeys } from '@/lib/hooks/useArticles';
import { feedKeys } from '@/lib/hooks/useFeeds';
import type { Feed } from '@/types/feed';
import { FailedFeeds } from './FailedFeeds';
import { FeedRow } from './FeedRow';

const EXPANDED_KEY = 'subscriptions-expanded-categories';

type Tab = 'subscriptions' | 'explore';

export default function SubscriptionsPage() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<Tab>('subscriptions');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const loadFeeds = useCallback(async () => {
    try {
      setFeeds((await fetchFeeds()) || []);
      setLoadFailed(false);
    } catch (error) {
      console.error('Failed to load feeds:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      setExpanded(new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]')));
    } catch {
      // ignore a corrupted value
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (isAuthenticated) void loadFeeds();
    else router.push('/login');
  }, [isAuthenticated, authLoading, router, loadFeeds]);

  /** Run a change on some feeds, then refresh whatever depends on subscriptions */
  const change = async (ids: string[], action: () => Promise<unknown>, done?: string) => {
    setNotice(null);
    setBusy((prev) => new Set([...prev, ...ids]));
    try {
      await action();
      if (done) setNotice({ text: done });
    } catch (error) {
      console.error('Failed to update subscriptions:', error);
      setNotice({ text: t('subscriptions.batch-operation-failed'), failed: true });
    } finally {
      await loadFeeds();
      void queryClient.invalidateQueries({ queryKey: feedKeys.all });
      void queryClient.invalidateQueries({ queryKey: articleKeys.all });
      setBusy((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
    }
  };

  const setSubscribed = (targets: Feed[], subscribe: boolean) => {
    const ids = targets.filter((f) => f.is_subscribed !== subscribe).map((f) => f.id);
    if (ids.length === 0) return;
    if (!subscribe && !confirm(t('subscriptions.confirm-unsubscribe', { count: ids.length }))) {
      return;
    }
    void change(
      ids,
      () => (subscribe ? batchSubscribe(ids) : batchUnsubscribe(ids)),
      subscribe
        ? t('subscriptions.subscribed', { count: ids.length })
        : t('subscriptions.unsubscribed', { count: ids.length })
    );
  };

  const handleImport = async (outlines: OPMLOutline[]) => {
    const results = await Promise.allSettled(
      outlines.map((feed) => addCustomFeed(feed.xmlUrl!, feed.text, feed.category))
    );
    const failed = results.filter((result) => result.status === 'rejected').length;
    setNotice({
      text: t('subscriptions.import-result', { added: outlines.length - failed, failed }),
      failed: failed > 0,
    });
    await loadFeeds();
  };

  const toggleExpanded = (category: string) => {
    const next = new Set(expanded);
    if (!next.delete(category)) next.add(category);
    setExpanded(next);
    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
  };

  if (authLoading || loading) {
    return (
      <div className="container mx-auto max-w-7xl space-y-4 px-4 py-6 md:px-6 lg:px-8">
        <h1 className="text-3xl font-bold">{t('subscriptions.title')}</h1>
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-lg" />
        ))}
      </div>
    );
  }

  if (!isAuthenticated) return null;

  const subscribed = feeds.filter((f) => f.is_subscribed);
  const failing = subscribed.filter(
    (f) => f.health_status === 'error' || f.health_status === 'unknown'
  );
  const needle = query.trim().toLowerCase();
  const visible = (tab === 'subscriptions' ? subscribed : feeds).filter(
    (f) =>
      !needle || [f.name, f.category, f.url].some((text) => text.toLowerCase().includes(needle))
  );
  const byCategory = new Map<string, Feed[]>();
  [...visible]
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
    .forEach((feed) =>
      byCategory.set(feed.category, [...(byCategory.get(feed.category) ?? []), feed])
    );

  return (
    <div className="container mx-auto max-w-7xl space-y-4 px-4 py-6 md:px-6 lg:px-8">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold">{t('subscriptions.title')}</h1>
          <p className="text-muted-foreground">
            {t('subscriptions.description', { subscribed: subscribed.length, total: feeds.length })}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <AddCustomFeedDialog
            onAddFeed={async (url, name, category) => {
              await addCustomFeed(url, name, category);
              await loadFeeds();
              setNotice({ text: t('forms.feed-dialog.add-success') });
            }}
            onPreviewFeed={previewFeed}
          />
          <OPMLImportExport feeds={feeds} onImport={handleImport} />
        </div>
      </div>

      {loadFailed && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
        >
          {t('subscriptions.load-failed')}
          <Button variant="outline" className="h-11" onClick={() => void loadFeeds()}>
            {t('buttons.retry')}
          </Button>
        </div>
      )}

      <FailedFeeds feeds={failing} />

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList className="grid h-auto w-full grid-cols-2 sm:inline-grid sm:w-72">
          <TabsTrigger value="subscriptions" className="min-h-[40px]">
            {t('subscriptions.my-subscriptions')}
          </TabsTrigger>
          <TabsTrigger value="explore" className="min-h-[40px]">
            {t('subscriptions.explore')}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('forms.placeholders.search-feed')}
            aria-label={t('forms.placeholders.search-feed')}
            className="h-11 pl-9"
          />
        </div>
        {tab === 'explore' && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-11 flex-1"
              disabled={busy.size > 0 || visible.every((f) => f.is_subscribed)}
              onClick={() => setSubscribed(visible, true)}
            >
              {t('subscriptions.subscribe-all')}
            </Button>
            <Button
              variant="outline"
              className="h-11 flex-1"
              disabled={busy.size > 0 || !visible.some((f) => f.is_subscribed)}
              onClick={() => setSubscribed(visible, false)}
            >
              {t('subscriptions.unsubscribe-all')}
            </Button>
          </div>
        )}
      </div>

      {notice && (
        <p
          role={notice.failed ? 'alert' : 'status'}
          className={notice.failed ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        >
          {notice.text}
        </p>
      )}

      {[...byCategory].map(([category, categoryFeeds]) => {
        const isOpen = !!needle || expanded.has(category);
        const count = categoryFeeds.filter((f) => f.is_subscribed).length;
        return (
          <section key={category} className="rounded-lg border bg-card">
            <h2>
              <button
                type="button"
                onClick={() => toggleExpanded(category)}
                aria-expanded={isOpen}
                className="flex min-h-[52px] w-full items-center gap-2 px-4 py-2 text-left"
              >
                {isOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 break-words font-semibold">{category}</span>
                <span className="shrink-0 text-sm text-muted-foreground">
                  {count} / {categoryFeeds.length}
                  <span className="sr-only"> {t('subscriptions.subscribed-simple')}</span>
                </span>
              </button>
            </h2>
            {isOpen && (
              <div className="space-y-2 px-3 pb-3">
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-[44px]"
                    disabled={busy.size > 0 || count === categoryFeeds.length}
                    onClick={() => setSubscribed(categoryFeeds, true)}
                  >
                    {t('subscriptions.subscribe-category')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-[44px]"
                    disabled={busy.size > 0 || count === 0}
                    onClick={() => setSubscribed(categoryFeeds, false)}
                  >
                    {t('subscriptions.unsubscribe-category')}
                  </Button>
                </div>
                <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {categoryFeeds.map((feed) => (
                    <FeedRow
                      key={feed.id}
                      feed={feed}
                      busy={busy.has(feed.id)}
                      onToggle={() => void change([feed.id], () => toggleSubscription(feed.id))}
                      onToggleNotification={() =>
                        void change([feed.id], () =>
                          updateFeedNotificationPreference(feed.id, !feed.notification_enabled)
                        )
                      }
                      onDelete={() => {
                        if (!confirm(t('subscriptions.confirm-delete', { name: feed.name })))
                          return;
                        void change(
                          [feed.id],
                          () => deleteFeed(feed.id),
                          t('subscriptions.feed-deleted', { name: feed.name })
                        );
                      }}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}

      {!loadFailed && visible.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-muted-foreground">
            {needle ? t('subscriptions.no-feeds-found') : t('articles-page.no-subs-title')}
          </p>
          {!needle && tab === 'subscriptions' && (
            <Button onClick={() => setTab('explore')}>{t('subscriptions.explore')}</Button>
          )}
        </div>
      )}
    </div>
  );
}
