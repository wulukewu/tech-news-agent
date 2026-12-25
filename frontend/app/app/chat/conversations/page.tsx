'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { FilterTabs, Page, PageHeader, ROW_LIST } from '@/components/layout';
import { ConversationCard } from '@/components/chat/ConversationCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { getConversations, type ConversationSummary } from '@/lib/api/conversations';
import { useI18n } from '@/contexts/I18nContext';
import { Plus, Search, Loader2, AlertCircle, Inbox } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

type FilterTab = 'all' | 'favorites' | 'archived';
type PlatformFilter = 'all' | 'web' | 'discord';

// ─── Constants ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 20;

// ─── Empty State ──────────────────────────────────────────────────────────────

function EmptyState({
  tab,
  searchQuery,
  onNewConversation,
}: {
  tab: FilterTab;
  searchQuery: string;
  onNewConversation: () => void;
}) {
  const { t } = useI18n();

  const message = searchQuery
    ? t('chat.empty-no-match', { query: searchQuery })
    : tab === 'favorites'
      ? t('chat.empty-no-favorites')
      : tab === 'archived'
        ? t('chat.empty-no-archived')
        : t('chat.empty-no-conversations');

  const description = searchQuery
    ? t('chat.empty-try-different')
    : tab === 'all'
      ? t('chat.empty-start-first')
      : null;

  return (
    <div className="flex flex-col items-center justify-center py-20 px-4 text-center">
      <div className="h-14 w-14 rounded-full bg-muted flex items-center justify-center mb-4">
        <Inbox className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
      </div>
      <p className="text-base font-medium text-foreground mb-1">{message}</p>
      {description && <p className="text-sm text-muted-foreground mb-6">{description}</p>}
      {tab === 'all' && !searchQuery && (
        <Button onClick={onNewConversation} className="cursor-pointer">
          <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
          {t('chat.new-conversation')}
        </Button>
      )}
    </div>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function ConversationRowSkeleton() {
  return (
    <div className="space-y-2 px-5 py-4">
      <Skeleton className="h-4 w-2/3 max-w-sm" />
      <Skeleton className="h-3 w-40" />
    </div>
  );
}

// ─── Main Page Content ────────────────────────────────────────────────────────

function ConversationsPageContent() {
  const router = useRouter();
  const { t } = useI18n();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [offset, setOffset] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');

  const sentinelRef = useRef<HTMLDivElement>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filter tab definitions (using i18n)
  const FILTER_TABS: { id: FilterTab; label: string }[] = [
    { id: 'all', label: t('chat.filter-all') },
    { id: 'favorites', label: t('chat.filter-favorites') },
    { id: 'archived', label: t('chat.filter-archived') },
  ];

  const PLATFORM_FILTERS: { id: PlatformFilter; label: string }[] = [
    { id: 'all', label: t('chat.all-platforms') },
    { id: 'web', label: t('chat.platform-web') },
    { id: 'discord', label: 'Discord' },
  ];

  // Debounce search input (300ms)
  useEffect(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [searchQuery]);

  // Build API filters from current UI state
  const buildFilters = useCallback(
    (currentOffset: number) => {
      const filters: Parameters<typeof getConversations>[0] = {
        limit: PAGE_SIZE,
        offset: currentOffset,
      };

      if (debouncedSearch) filters.search = debouncedSearch;

      if (platformFilter !== 'all') {
        filters.platform = platformFilter;
      }

      if (activeTab === 'favorites') {
        filters.is_favorite = true;
        filters.is_archived = false;
      } else if (activeTab === 'archived') {
        filters.is_archived = true;
      } else {
        filters.is_archived = false;
      }

      return filters;
    },
    [debouncedSearch, activeTab, platformFilter]
  );

  // Initial / filter-change load
  const loadConversations = useCallback(async () => {
    setLoading(true);
    setError(null);
    setOffset(0);
    try {
      const result = await getConversations(buildFilters(0));
      setConversations(result.items);
      setHasNextPage(result.has_next);
      setOffset(result.items.length);
    } catch (err) {
      console.error('Failed to load conversations:', err);
      setError(t('chat.error-load-failed'));
    } finally {
      setLoading(false);
    }
  }, [buildFilters, t]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Load more (infinite scroll)
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasNextPage) return;
    setLoadingMore(true);
    try {
      const result = await getConversations(buildFilters(offset));
      setConversations((prev) => [...prev, ...result.items]);
      setHasNextPage(result.has_next);
      setOffset((prev) => prev + result.items.length);
    } catch (err) {
      console.error('Failed to load more conversations:', err);
      setError(t('chat.error-load-failed'));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasNextPage, buildFilters, offset, t]);

  // Infinite scroll observer
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !loadingMore && !error) {
          loadMore();
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, loadingMore, loadMore, error]);

  // Handle card update (favorite/archive toggled from card)
  const handleConversationUpdate = useCallback(
    (updated: ConversationSummary) => {
      const belongs =
        updated.is_archived === (activeTab === 'archived') &&
        (activeTab !== 'favorites' || updated.is_favorite);
      setConversations((prev) =>
        belongs
          ? prev.map((c) => (c.id === updated.id ? updated : c))
          : prev.filter((c) => c.id !== updated.id)
      );
      // Keep the next page aligned with what the server now filters out
      if (!belongs) setOffset((prev) => Math.max(0, prev - 1));
    },
    [activeTab]
  );

  const handleConversationDeleted = useCallback((id: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setOffset((prev) => Math.max(0, prev - 1));
  }, []);

  // Create new conversation — navigate to chat page to start fresh
  const handleNewConversation = () => {
    router.push('/app/chat');
  };

  // Tab change resets search and platform filter
  const handleTabChange = (tab: FilterTab) => {
    setActiveTab(tab);
    setSearchQuery('');
    setDebouncedSearch('');
  };

  return (
    <Page>
      <PageHeader
        back={{ href: '/app/chat', label: t('chat.back-to-new') }}
        title={t('chat.conversations-title')}
        actions={
          <Button onClick={handleNewConversation} className="h-11">
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('chat.new-conversation')}
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="conversation-search"
            type="search"
            aria-label={t('chat.search-conversations')}
            placeholder={t('chat.search-placeholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-11 pl-9"
          />
        </div>
        <Select
          value={platformFilter}
          onValueChange={(next) => setPlatformFilter(next as PlatformFilter)}
        >
          <SelectTrigger className="h-11 sm:w-48" aria-label={t('chat.platform-filter-aria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PLATFORM_FILTERS.map((platform) => (
              <SelectItem key={platform.id} value={platform.id}>
                {platform.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <FilterTabs
        label={t('chat.filter-tabs-aria')}
        value={activeTab}
        options={FILTER_TABS.map((tab) => ({ value: tab.id, label: tab.label }))}
        onChange={handleTabChange}
        className="border-b"
      />

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span>{error}</span>
          <button
            onClick={() => {
              setError(null);
              if (conversations.length) loadMore();
              else loadConversations();
            }}
            className="ml-auto min-h-11 min-w-11 cursor-pointer text-xs underline hover:no-underline"
          >
            {t('chat.retry')}
          </button>
        </div>
      )}

      {/* Content area */}
      {loading ? (
        <div role="status" aria-label={t('chat.loading-conversations-aria')} className={ROW_LIST}>
          {Array.from({ length: 6 }).map((_, i) => (
            <ConversationRowSkeleton key={i} />
          ))}
          <span className="sr-only">{t('chat.loading-conversations-aria')}</span>
        </div>
      ) : conversations.length === 0 && !error ? (
        <EmptyState
          tab={activeTab}
          searchQuery={debouncedSearch}
          onNewConversation={handleNewConversation}
        />
      ) : (
        <>
          <div role="list" aria-label={t('chat.conversation-list-aria')} className={ROW_LIST}>
            {conversations.map((conv) => (
              <div key={conv.id} role="listitem">
                <ConversationCard
                  conversation={conv}
                  onUpdate={handleConversationUpdate}
                  onDeleted={handleConversationDeleted}
                />
              </div>
            ))}
          </div>

          {/* Infinite scroll sentinel */}
          <div ref={sentinelRef} className="h-px" aria-hidden="true" />

          {/* Loading more indicator */}
          {loadingMore && (
            <div role="status" aria-live="polite" className="flex justify-center py-6">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">{t('chat.loading-more-aria')}</span>
            </div>
          )}

          {/* End of list */}
          {!hasNextPage && conversations.length > 0 && (
            <p role="status" className="text-center text-xs text-muted-foreground py-6">
              {t('chat.end-of-list', { count: conversations.length })}
            </p>
          )}
        </>
      )}
    </Page>
  );
}

// ─── Page Export ──────────────────────────────────────────────────────────────

export default function ConversationsPage() {
  return <ConversationsPageContent />;
}
