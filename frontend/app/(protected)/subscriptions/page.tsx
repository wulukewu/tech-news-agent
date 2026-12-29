'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { FilterTabs, Page, PageHeader, ROW_LIST } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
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
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import { feedKeys } from '@/lib/hooks/useFeeds';
import { cn } from '@/lib/utils';
import type { Feed } from '@/types/feed';
import { FailedFeeds } from './FailedFeeds';
import { FeedRow } from './FeedRow';

const EXPANDED_KEY = 'subscriptions-expanded-categories';

type Tab = 'subscriptions' | 'explore';

export default function SubscriptionsPage() {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; failed?: boolean } | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<Tab>('subscriptions');
  const [query, setQuery] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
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
    void loadFeeds();
  }, [loadFeeds]);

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

  if (loading) {
    return (
      <Page>
        <PageHeader title={t('subscriptions.title')} />
        <Skeleton className="h-11" />
        <Skeleton className="h-96 rounded-xl" />
      </Page>
    );
  }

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
  const openCategory =
    picked && byCategory.has(picked) ? picked : ([...byCategory.keys()][0] ?? '');

  const countOf = (items: Feed[]) => (
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {tab === 'subscriptions' ? (
        items.length
      ) : (
        <>
          {items.filter((f) => f.is_subscribed).length} / {items.length}
          <span className="sr-only"> {t('subscriptions.subscribed-simple')}</span>
        </>
      )}
    </span>
  );

  const categoryActions = (items: Feed[]) => (
    <div className="flex">
      {items.some((f) => !f.is_subscribed) && (
        <Button
          variant="ghost"
          className="h-11 px-3"
          disabled={busy.size > 0}
          onClick={() => setSubscribed(items, true)}
        >
          {t('subscriptions.subscribe-category')}
        </Button>
      )}
      {items.some((f) => f.is_subscribed) && (
        <Button
          variant="ghost"
          className="h-11 px-3 text-muted-foreground"
          disabled={busy.size > 0}
          onClick={() => setSubscribed(items, false)}
        >
          {t('subscriptions.unsubscribe-category')}
        </Button>
      )}
    </div>
  );

  const feedRows = (items: Feed[]) => (
    <ul className="divide-y">
      {items.map((feed) => (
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
            if (!confirm(t('subscriptions.confirm-delete', { name: feed.name }))) return;
            void change(
              [feed.id],
              () => deleteFeed(feed.id),
              t('subscriptions.feed-deleted', { name: feed.name })
            );
          }}
        />
      ))}
    </ul>
  );

  return (
    <Page>
      <PageHeader
        title={t('subscriptions.title')}
        description={t('subscriptions.description', {
          subscribed: subscribed.length,
          total: feeds.length,
        })}
        actions={
          <AddCustomFeedDialog
            onAddFeed={async (url, name, category) => {
              await addCustomFeed(url, name, category);
              await loadFeeds();
              setNotice({ text: t('forms.feed-dialog.add-success') });
            }}
            onPreviewFeed={previewFeed}
          />
        }
      />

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

      <FilterTabs
        label={t('subscriptions.title')}
        value={tab}
        options={[
          {
            value: 'subscriptions',
            label: t('subscriptions.my-subscriptions'),
            count: subscribed.length,
          },
          { value: 'explore', label: t('subscriptions.explore'), count: feeds.length },
        ]}
        onChange={setTab}
        className="border-b"
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-64">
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
        {!isDesktop && (
          <Button
            variant="outline"
            className="h-11 gap-1 px-3 aria-expanded:text-primary"
            aria-expanded={manageOpen}
            aria-controls="subscription-opml"
            onClick={() => setManageOpen(!manageOpen)}
          >
            {t('subscriptions.manage')}
            <ChevronDown className={cn(manageOpen && 'rotate-180')} aria-hidden="true" />
          </Button>
        )}
        <div
          id="subscription-opml"
          hidden={!isDesktop && !manageOpen}
          className="basis-full lg:basis-auto"
        >
          <OPMLImportExport feeds={feeds} onImport={handleImport} />
        </div>
        {tab === 'explore' && (
          <div className="flex basis-full gap-2 lg:basis-auto">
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

      {isDesktop && !needle ? (
        byCategory.size > 0 && (
          <div className="grid grid-cols-[17rem_minmax(0,1fr)] items-start gap-6">
            <nav
              aria-label={t('subscriptions.categories-label')}
              className="rounded-2xl border bg-card p-2"
            >
              <ul className="space-y-0.5">
                {[...byCategory].map(([category, categoryFeeds]) => (
                  <li key={category}>
                    <button
                      type="button"
                      aria-current={category === openCategory ? 'true' : undefined}
                      onClick={() => setPicked(category)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current]:bg-primary/10 aria-[current]:font-semibold aria-[current]:text-primary"
                    >
                      <span className="min-w-0 break-words">{category}</span>
                      {countOf(categoryFeeds)}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
            <section aria-label={openCategory} className="sticky top-24 min-w-0">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">{openCategory}</h2>
                {categoryActions(byCategory.get(openCategory) ?? [])}
              </div>
              <div className={cn(ROW_LIST, 'max-h-[calc(100dvh-11rem)] overflow-y-auto')}>
                {feedRows(byCategory.get(openCategory) ?? [])}
              </div>
            </section>
          </div>
        )
      ) : (
        <div className="space-y-3">
          {[...byCategory].map(([category, categoryFeeds]) => {
            const isOpen = !!needle || expanded.has(category);
            return (
              <section key={category} className={ROW_LIST}>
                <h2>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(category)}
                    aria-expanded={isOpen}
                    className="flex min-h-[52px] w-full items-center gap-2 px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-expanded:bg-primary/10 aria-expanded:text-primary"
                  >
                    <ChevronRight
                      className={cn(
                        'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                        isOpen && 'rotate-90'
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 break-words font-semibold">{category}</span>
                    {countOf(categoryFeeds)}
                  </button>
                </h2>
                {isOpen && (
                  <div>
                    <div className="px-2 pt-1">{categoryActions(categoryFeeds)}</div>
                    {feedRows(categoryFeeds)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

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
    </Page>
  );
}
