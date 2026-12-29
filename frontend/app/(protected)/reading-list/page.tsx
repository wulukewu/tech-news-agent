'use client';

import { Suspense, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BookMarked, Trash2 } from 'lucide-react';
import { FilterTabs, Page, PageHeader, ROW_LIST } from '@/components/layout';
import { ArticleListSkeleton } from '@/components/LoadingSkeleton';
import { ReadingListItem } from '@/components/reading-list/ReadingListItem';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useI18n } from '@/contexts/I18nContext';
import { useReadingSession } from '@/contexts/ReadingSession';
import { getConversationMessages } from '@/lib/api/conversations';
import { useInfiniteScroll } from '@/lib/hooks/useInfiniteScroll';
import {
  useAddToReadingList,
  useReadingListFeed,
  useRemoveFromReadingList,
  useUpdateReadingListRating,
  useUpdateReadingListStatus,
} from '@/lib/hooks/useReadingList';
import type { ReadingListItem as ReadingListEntry, ReadingListStatus } from '@/types/readingList';

const EMPTY_KEYS = {
  all: ['reading-list-page.empty-title', 'reading-list-page.empty-description'],
  Unread: ['reading-list-page.empty-unread-title', 'reading-list-page.empty-unread-desc'],
  Read: ['reading-list-page.empty-read-title', 'reading-list-page.empty-read-desc'],
  Archived: ['reading-list-page.empty-archived-title', 'reading-list-page.empty-archived-desc'],
} as const;

/** The selected tab is kept in the URL; "Unread" is the default */
function statusFromParam(param: string | null): ReadingListStatus | null {
  if (param === 'all') return null;
  if (param === 'read') return 'Read';
  if (param === 'archived') return 'Archived';
  return 'Unread';
}

function ReadingListContent() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const status = statusFromParam(searchParams.get('status'));
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [removed, setRemoved] = useState<ReadingListEntry[]>([]);
  const [failed, setFailed] = useState(false);

  const feed = useReadingListFeed(status ?? undefined);
  const updateStatus = useUpdateReadingListStatus();
  const updateRating = useUpdateReadingListRating();
  const removeItem = useRemoveFromReadingList();
  const addItem = useAddToReadingList();

  const items = useMemo(() => feed.data?.pages.flatMap((page) => page.items) ?? [], [feed.data]);
  const session = useReadingSession();
  // 若送出問題後立刻回到清單，等答案送達就更新續讀入口。
  const bookmarks = useSyncExternalStore(
    session.subscribe,
    session.getBookmarks,
    session.getBookmarks
  );
  const savedIds = useMemo(() => new Set(items.map((item) => item.articleId)), [items]);
  const bookmark = bookmarks.find((entry) => savedIds.has(entry.articleId));
  // 只為最近的一筆向已驗證身分的 API 取回問題，避免逐篇查詢。
  const lastQuestion = useQuery({
    queryKey: ['last-question', session.userId, bookmark?.conversationId],
    enabled: !!bookmark && !bookmark.question,
    queryFn: async () => {
      if (!bookmark) return null;
      const messages = await getConversationMessages(bookmark.conversationId, {
        limit: 2,
        ascending: false,
      });
      return messages.find((m) => m.role === 'user')?.content ?? null;
    },
    retry: false,
    gcTime: 0,
  });
  const question = bookmark?.question ?? lastQuestion.data;
  // 載入後續頁面時不把新項目移到頁首。
  const featured = feed.data?.pages[0]?.items.find(
    (item) => item.articleId === bookmark?.articleId
  );
  const ordered = featured ? [featured, ...items.filter((item) => item !== featured)] : items;
  const total = feed.data?.pages[0]?.totalCount ?? 0;
  const isSelecting = selected !== null;

  const sentinelRef = useInfiniteScroll({
    onLoadMore: () => void feed.fetchNextPage(),
    hasMore: !!feed.hasNextPage && !feed.isFetchNextPageError,
    loading: feed.isFetchingNextPage,
  });

  const changeStatus = (next: ReadingListStatus | null) => {
    setSelected(null);
    const param = next ? next.toLowerCase() : 'all';
    window.history.replaceState(
      null,
      '',
      param === 'unread' ? window.location.pathname : `?status=${param}`
    );
  };

  const attempt = async (action: () => Promise<unknown>) => {
    setFailed(false);
    try {
      await action();
    } catch (error) {
      console.error('Reading list update failed:', error);
      setFailed(true);
    }
  };

  const remove = (targets: ReadingListEntry[]) =>
    attempt(async () => {
      setRemoved([]);
      for (const item of targets) {
        await removeItem.mutateAsync(item.articleId);
        setRemoved((prev) => [...prev, item]);
      }
    });

  const restore = () =>
    attempt(async () => {
      for (const item of removed) {
        await addItem.mutateAsync(item.articleId);
        if (item.status !== 'Unread') {
          await updateStatus.mutateAsync({ articleId: item.articleId, status: item.status });
        }
        if (item.rating) {
          await updateRating.mutateAsync({ articleId: item.articleId, rating: item.rating });
        }
      }
      setRemoved([]);
    });

  const batch = async (action: (targets: ReadingListEntry[]) => Promise<unknown>) => {
    const targets = items.filter((item) => selected?.has(item.articleId));
    await action(targets);
    setSelected(null);
  };

  const toggle = (articleId: string) => {
    const next = new Set(selected);
    if (!next.delete(articleId)) next.add(articleId);
    setSelected(next);
  };

  const renderList = () => {
    if (feed.isLoading) return <ArticleListSkeleton />;

    if (feed.isError && items.length === 0) {
      return (
        <div role="alert" className="flex flex-col items-center gap-3 py-16 text-center">
          <h2 className="text-xl font-semibold">{t('reading-list-page.error-title')}</h2>
          <Button onClick={() => void feed.refetch()}>{t('buttons.retry')}</Button>
        </div>
      );
    }

    if (items.length === 0) {
      const [title, description] = EMPTY_KEYS[status ?? 'all'];
      return (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <BookMarked className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-xl font-semibold">{t(title)}</h2>
          <p className="max-w-md text-muted-foreground">{t(description)}</p>
          <Button asChild>
            <Link href="/articles">{t('reading-list-page.browse-articles')}</Link>
          </Button>
        </div>
      );
    }

    return (
      <>
        <div className={ROW_LIST}>
          {ordered.map((item) => (
            <div key={item.articleId} className="flex items-start">
              {isSelecting && (
                <label className="ml-2 mt-3 flex h-11 w-11 shrink-0 items-center justify-center">
                  <Checkbox
                    className="h-5 w-5 min-h-0 min-w-0"
                    checked={selected.has(item.articleId)}
                    onCheckedChange={() => toggle(item.articleId)}
                    aria-label={t('reading-list-page.select-item', { title: item.title })}
                  />
                </label>
              )}
              <div className="min-w-0 flex-1">
                <ReadingListItem
                  item={item}
                  resume={
                    bookmark?.articleId === item.articleId && question
                      ? { question, conversationId: bookmark.conversationId }
                      : undefined
                  }
                  showStatus={status === null}
                  onStatusChange={(articleId, next) =>
                    attempt(() => updateStatus.mutateAsync({ articleId, status: next }))
                  }
                  onRatingChange={(articleId, rating) =>
                    attempt(() => updateRating.mutateAsync({ articleId, rating }))
                  }
                  onRemove={(target) => remove([target])}
                />
              </div>
            </div>
          ))}
        </div>
        {feed.hasNextPage && (
          <div ref={sentinelRef} className="flex justify-center py-8">
            <Button
              variant="outline"
              className="h-11"
              onClick={() => void feed.fetchNextPage()}
              disabled={feed.isFetchingNextPage}
            >
              {feed.isFetchingNextPage
                ? t('reading-list-page.loading-more-sr')
                : t('articles-page.load-more')}
            </Button>
          </div>
        )}
      </>
    );
  };

  return (
    <Page>
      <PageHeader
        title={t('reading-list-page.title')}
        description={
          feed.isSuccess && total > 0 ? t('articles-page.total', { count: total }) : undefined
        }
        actions={
          items.length > 0 && (
            <Button
              variant="outline"
              className="h-11"
              onClick={() => setSelected(isSelecting ? null : new Set())}
            >
              {isSelecting
                ? t('reading-list-page.cancel-button')
                : t('reading-list-page.select-button')}
            </Button>
          )
        }
      />

      <FilterTabs
        label={t('reading-list-page.filter-aria')}
        value={status ?? 'all'}
        options={[
          { value: 'Unread', label: t('reading-list-page.filter-unread') },
          { value: 'Read', label: t('reading-list-page.filter-read') },
          { value: 'Archived', label: t('reading-list-page.filter-archived') },
          { value: 'all', label: t('reading-list-page.filter-all') },
        ]}
        onChange={(next) => changeStatus(next === 'all' ? null : next)}
        className="border-b"
      />

      {removed.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm"
        >
          <span className="min-w-0 break-words">
            {removed.length === 1
              ? t('reading-list-page.removed-one', { title: removed[0].title })
              : t('reading-list-page.removed-many', { count: removed.length })}
          </span>
          <Button variant="outline" className="h-11" onClick={restore} disabled={addItem.isPending}>
            {t('reading-list-page.undo')}
          </Button>
        </div>
      )}

      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('reading-list-page.action-failed')}
        </p>
      )}

      {isSelecting && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3">
          <Button
            variant="ghost"
            className="h-11"
            onClick={() =>
              setSelected(
                selected.size === items.length
                  ? new Set()
                  : new Set(items.map((item) => item.articleId))
              )
            }
          >
            {selected.size === items.length
              ? t('reading-list-page.deselect-all')
              : t('reading-list-page.select-all')}
          </Button>
          <span className="mr-auto text-sm text-muted-foreground">
            {t('reading-list-page.selected-count', { count: selected.size })}
          </span>
          <Button
            className="h-11"
            disabled={selected.size === 0 || updateStatus.isPending}
            onClick={() =>
              batch((targets) =>
                attempt(async () => {
                  for (const { articleId } of targets) {
                    await updateStatus.mutateAsync({ articleId, status: 'Read' });
                  }
                })
              )
            }
          >
            {t('reading-list-page.batch-mark-read')}
          </Button>
          <Button
            variant="destructive"
            className="h-11 gap-1.5"
            disabled={selected.size === 0 || removeItem.isPending}
            onClick={() => batch(remove)}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t('reading-list-page.batch-remove')}
          </Button>
        </div>
      )}

      {renderList()}
    </Page>
  );
}

export default function ReadingListPage() {
  return (
    <Suspense fallback={<ArticleListSkeleton />}>
      <ReadingListContent />
    </Suspense>
  );
}
