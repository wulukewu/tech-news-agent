'use client';

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/contexts/I18nContext';
import { useReadingSession } from '@/contexts/ReadingSession';
import { Button } from '@/components/ui/button';
import { hasBottomNav } from '@/components/BottomNav';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api/client';
import { retryMinutes } from '@/lib/api/errors';
import { fetchArticle } from '@/lib/api/articles';
import { cachedArticle } from '@/lib/hooks/useArticles';
import { useRefreshDiscovery } from '@/lib/hooks/useDiscovery';
import { toast } from '@/lib/toast';
import type { Article } from '@/types/article';
import {
  getConversation,
  getConversationMessages,
  exportConversation,
  type ConversationDetail,
  type ConversationMessage,
} from '@/lib/api/conversations';
import { AlertCircle, BookOpen, History, Loader2, Settings } from 'lucide-react';
import { type QAResponse, type SendFailure } from './types';
import { SettingsSidebar } from './components/SettingsSidebar';
import { HistorySidebar } from './components/HistorySidebar';
import { ReferenceDrawer, type DrawerArticle } from './components/ReferenceDrawer';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { SidePanel } from './components/SidePanel';

type Panel = 'history' | 'refs' | 'settings';

interface ChatTarget {
  id: string | null;
  subject: { id: string; title: string } | null;
}

function targetKey({ id, subject }: ChatTarget) {
  if (id) return `chat:${id}`;
  return subject ? `article:${subject.id}` : 'new';
}

// 瀏覽器往返時，頁面元件可能還持有上一個對話的編號。
function browserTarget(): ChatTarget | null {
  const { pathname, search } = window.location;
  const match = /^\/chat(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match || match[1] === 'conversations') return null;
  if (match[1]) return { id: match[1], subject: null };
  const params = new URLSearchParams(search);
  const id = params.get('articleId');
  return { id: null, subject: id ? { id, title: params.get('articleTitle') ?? '' } : null };
}

async function loadThread(id: string) {
  const [conversation, newestFirst] = await Promise.all([
    getConversation(id),
    getConversationMessages(id, { limit: 100, ascending: false }),
  ]);
  if (conversation.id !== id) throw new Error('Unexpected conversation id');
  return { conversation, messages: [...newestFirst].reverse() };
}

// Answers involve a search plus an LLM call, which can outlast the default API timeout.
const ANSWER_TIMEOUT = 90000;

async function askQuestion(
  id: string | null,
  query: string,
  articleId: string | undefined,
  onCreated: (id: string) => void
) {
  if (!id) {
    const res = await apiClient.post<{
      success: boolean;
      data: { conversation_id: string; query_result?: QAResponse };
    }>(
      '/api/qa/conversations',
      { initial_query: query, article_id: articleId },
      { timeout: ANSWER_TIMEOUT }
    );
    id = res.data.data.conversation_id;
    onCreated(id);
    if (res.data.data.query_result) return { id, data: res.data.data.query_result };
  }
  const res = await apiClient.post<{ success: boolean; data: QAResponse }>(
    `/api/qa/conversations/${id}/continue`,
    { query, article_id: articleId },
    { timeout: ANSWER_TIMEOUT }
  );
  return { id, data: res.data.data };
}

/** Matches the md / xl Tailwind breakpoints below which the side panels become drawers. */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function toDrawerArticles(messages: ConversationMessage[]): DrawerArticle[] {
  const list: DrawerArticle[] = [];
  for (const msg of messages) {
    const articles = (msg.metadata?.articles ?? []) as Array<Record<string, any>>;
    for (const art of articles) {
      const id = art.article_id || art.id;
      if (!id || list.some((a) => a.id === id)) continue;
      list.push({
        id,
        title: art.title,
        url: art.url,
        summary: art.summary || art.ai_summary || art.aiSummary || '',
        category: art.category || '',
        tinkeringIndex: art.tinkeringIndex || art.tinkering_index,
        readingTime: art.reading_time || art.readingTime,
        keyInsights:
          art.key_insights ||
          art.keyInsights ||
          (art.actionable_takeaway ? [art.actionable_takeaway] : []),
        actionableTakeaway: art.actionable_takeaway || art.actionableTakeaway,
        feedName: art.feedName || art.feed_name,
        publishedAt: art.published_at || art.publishedAt,
      });
    }
  }
  return list;
}

const fromArticle = (art: Article): DrawerArticle => ({
  id: art.id,
  title: art.title,
  url: art.url,
  summary: art.aiSummary,
  readingGuide: art.readingGuide,
  category: art.category,
  tinkeringIndex: art.tinkeringIndex,
  actionableTakeaway: art.actionableTakeaway,
  feedName: art.feedName,
  publishedAt: art.publishedAt,
});

export function ChatShell({
  initialId,
  initialArticleId,
  initialArticleTitle,
}: {
  initialId: string | null;
  initialArticleId?: string | null;
  initialArticleTitle?: string | null;
}) {
  const { t } = useI18n();
  const refreshDiscovery = useRefreshDiscovery();
  const { drafts, pendingSends, articleForConversation, rememberQuestion, openGuides } =
    useReadingSession();
  const pathname = usePathname() ?? '';

  const [target, setTarget] = useState<ChatTarget>(() => ({
    id: initialId,
    subject: initialArticleId ? { id: initialArticleId, title: initialArticleTitle ?? '' } : null,
  }));
  const { id: activeId, subject } = target;
  const draftKey = targetKey(target);
  const [conversation, setConversation] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(initialId));
  const [loadError, setLoadError] = useState(false);
  const [input, setInput] = useState(() => drafts.get(draftKey) ?? '');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<SendFailure | null>(null);
  const [exporting, setExporting] = useState(false);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);

  const [historyVisible, setHistoryVisible] = useState(true);
  const [sidePanel, setSidePanel] = useState<'refs' | 'settings' | null>('refs');
  const [drawer, setDrawer] = useState<Panel | null>(null);
  const queryClient = useQueryClient();
  const [selectedReferenceId, setSelectedReferenceId] = useState<string | null>(null);
  const [initialArticle, setInitialArticle] = useState<DrawerArticle | null>(null);

  const historyInline = useMediaQuery('(min-width: 768px)');
  const panelInline = useMediaQuery('(min-width: 1280px)');

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Bumped whenever the shown conversation changes, so late responses are dropped.
  const generation = useRef(0);
  const shownKey = useRef<string | null>(null);

  // Only desktop gets auto focus; on touch screens it would pop up the keyboard.
  const focusInput = useCallback(() => {
    if (window.matchMedia?.('(pointer: fine)').matches) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, []);

  useLayoutEffect(() => {
    setInput(drafts.get(draftKey) ?? '');
  }, [drafts, draftKey, loading, sending]);

  const changeInput = (value: string) => {
    if (value) drafts.set(draftKey, value);
    else drafts.delete(draftKey);
    setInput(value);
  };

  const articles = useMemo(() => {
    const list = toDrawerArticles(messages);
    if (!initialArticle) return list;
    // The article as it was opened knows more than the one stored with an answer.
    return [initialArticle, ...list.filter((a) => a.id !== initialArticle.id)];
  }, [messages, initialArticle]);

  // Show the newest question, or the start of the newest answer.
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    if (messages.length === 0) {
      box.scrollTop = 0;
      return;
    }
    const last = box.lastElementChild as HTMLElement | null;
    const isAnswer = !sending && messages[messages.length - 1].role === 'assistant';
    box.scrollTop =
      isAnswer && last
        ? box.scrollTop + last.getBoundingClientRect().top - box.getBoundingClientRect().top - 16
        : box.scrollHeight;
  }, [messages, sending, loading]);

  useEffect(() => {
    if (!loading) focusInput();
  }, [loading, activeId, focusInput]);

  const openChat = useCallback(
    async (next: ChatTarget, retry = false) => {
      const key = targetKey(next);
      if (!retry && shownKey.current === key) return;
      shownKey.current = key;
      const current = ++generation.current;
      const { id, subject } = next;
      const pending = pendingSends.get(key);
      const known = subject && cachedArticle(queryClient, subject.id);
      setTarget(next);
      setConversation(null);
      setMessages([]);
      setSending(false);
      setFailed(null);
      setLoadError(false);
      setLoading(Boolean(id || pending));
      setInitialArticle(known ? fromArticle(known) : null);
      setSelectedReferenceId(subject?.id ?? null);
      setDrawer(null);

      if (subject) {
        fetchArticle(subject.id)
          .then((art) => {
            if (generation.current === current && art.id === subject.id) {
              setInitialArticle(fromArticle(art));
            }
          })
          .catch((err) => {
            if (generation.current === current) console.error('Failed to load article:', err);
          });
      }

      try {
        // 送出失敗時先讓發送端恢復草稿，再開放輸入。
        if (pending) await pending.catch(() => {});
        if (!id || generation.current !== current) return;
        const thread = await loadThread(id);
        if (generation.current !== current) return;
        setConversation(thread.conversation);
        setMessages(thread.messages);
      } catch {
        if (generation.current === current) setLoadError(true);
      } finally {
        if (generation.current === current) setLoading(false);
      }
    },
    [pendingSends, queryClient]
  );

  useLayoutEffect(() => {
    // 上一頁與下一頁先依網址同步；Next 稍後更新路由時，略過已載入的對話。
    const sync = () => {
      const next = browserTarget();
      if (next) void openChat(next);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [pathname, initialId, initialArticleId, initialArticleTitle, openChat]);

  useLayoutEffect(() => {
    return () => {
      generation.current += 1;
      shownKey.current = null;
    };
  }, []);

  const selectConversation = (id: string | null) => {
    setDrawer(null);
    const next = { id, subject: null };
    if (shownKey.current === targetKey(next)) return;
    window.history.pushState(null, '', id ? `/chat/${id}` : '/chat');
    void openChat(next);
  };

  const startNewChat = () => {
    selectConversation(null);
    focusInput();
  };

  const send = async (text: string) => {
    const query = text.trim();
    if (!query || sending || loading || loadError) return;
    let key = draftKey;
    const current = generation.current;
    const stale = () => {
      const route = browserTarget();
      return generation.current !== current || !route || targetKey(route) !== key;
    };
    if (stale() || pendingSends.has(key)) return;
    const now = new Date().toISOString();
    const optimistic: ConversationMessage = {
      id: `user-${Date.now()}`,
      conversation_id: activeId ?? '',
      role: 'user',
      content: query,
      platform: 'web',
      created_at: now,
    };

    setMessages((prev) => [...prev, optimistic]);
    setSending(true);
    setFailed(null);

    const articleId = messages.length === 0 ? subject?.id : undefined;
    const request = askQuestion(activeId, query, articleId, (id) => {
      if (stale()) return;
      // 第一次回答失敗時，要能在已建立的對話內用原稿重試。
      const previousKey = key;
      const next = { id, subject };
      key = targetKey(next);
      shownKey.current = key;
      pendingSends.delete(previousKey);
      pendingSends.set(key, request);
      const draft = drafts.get(previousKey);
      if (draft) {
        drafts.set(key, draft);
        drafts.delete(previousKey);
      }
      setTarget(next);
      window.history.pushState(null, '', `/chat/${id}`);
    });
    pendingSends.set(key, request);
    try {
      const { id, data } = await request;
      if (drafts.get(key) === text) drafts.delete(key);
      const boundArticle = articleId ?? articleForConversation(id);
      if (boundArticle) rememberQuestion(boundArticle, id, query);
      if (data.intent === 'preference') void refreshDiscovery();
      setSidebarRefreshKey((k) => k + 1);
      if (stale()) return;

      const answer: ConversationMessage = {
        id: `assistant-${Date.now()}`,
        conversation_id: id,
        role: 'assistant',
        content: data.insights?.join('\n') || '',
        platform: 'web',
        created_at: new Date().toISOString(),
        metadata: {
          articles: data.articles,
          insights: data.insights,
          recommendations: data.recommendations,
          response_time: data.response_time,
          intent: data.intent ?? 'question',
        },
      };
      setMessages((prev) => [...prev, answer]);
      if (data.articles?.length) setSelectedReferenceId(data.articles[0].article_id);

      getConversation(id)
        .then((conv) => !stale() && conv.id === id && setConversation(conv))
        .catch(() => {});
    } catch (err) {
      console.error('Failed to send question:', err);
      if (!drafts.has(key)) drafts.set(key, text);
      if (stale()) return;
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setFailed({ retryMinutes: retryMinutes(err) });
    } finally {
      pendingSends.delete(key);
      if (!stale()) {
        setSending(false);
        focusInput();
      }
    }
  };

  const handleExport = async () => {
    if (exporting || !activeId) return;
    setExporting(true);
    try {
      const blob = await exportConversation(activeId, 'markdown');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `conversation-${activeId.slice(0, 8)}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('chat.export-failed'));
    } finally {
      setExporting(false);
    }
  };

  const fillInput = (prompt: string) => {
    if (sending || loading) return;
    changeInput(prompt);
    setDrawer(null);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  const guide =
    initialArticle?.readingGuide ??
    Array.from(openGuides.values()).find((entry) => entry.articleId === subject?.id)?.guide;
  const hasRefs = articles.length > 0;
  const openPanel = panelInline
    ? sidePanel === 'settings' && conversation
      ? 'settings'
      : sidePanel === 'refs' && hasRefs
        ? 'refs'
        : null
    : drawer;
  const historyOpen = historyInline ? historyVisible : drawer === 'history';

  const togglePanel = (panel: 'refs' | 'settings') => {
    if (panelInline) setSidePanel(openPanel === panel ? null : panel);
    else setDrawer(panel);
  };

  const history = (className?: string) => (
    <HistorySidebar
      className={className}
      activeId={activeId}
      onNewChat={startNewChat}
      onSelect={selectConversation}
      refreshKey={sidebarRefreshKey}
    />
  );
  const references = (className?: string, hideHeading?: boolean) => (
    <ReferenceDrawer
      className={className}
      hideHeading={hideHeading}
      articles={articles}
      selectedArticleId={selectedReferenceId}
      onSelectArticle={setSelectedReferenceId}
      onQuickAsk={fillInput}
    />
  );
  const settings = (className?: string, hideHeading?: boolean) =>
    conversation && (
      <SettingsSidebar
        className={className}
        hideHeading={hideHeading}
        conversation={conversation}
        onUpdate={(updates) => {
          setConversation((prev) =>
            prev?.id === conversation.id ? { ...prev, ...updates } : prev
          );
          setSidebarRefreshKey((k) => k + 1);
        }}
        onDeleted={() => {
          setSidebarRefreshKey((k) => k + 1);
          if (shownKey.current === `chat:${conversation.id}`) startNewChat();
        }}
        onExport={handleExport}
        exporting={exporting}
      />
    );

  const headerButton = 'h-11 w-11 flex-shrink-0 cursor-pointer p-0';

  return (
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 top-16 z-30 flex overflow-hidden border-t bg-background',
        hasBottomNav(pathname) && 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] lg:bottom-0'
      )}
    >
      {historyInline && historyVisible && history('w-64 flex-shrink-0 border-r')}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-shrink-0 items-center gap-1 border-b bg-card/60 px-2 py-1">
          <Button
            variant="ghost"
            onClick={() => (historyInline ? setHistoryVisible((v) => !v) : setDrawer('history'))}
            className={headerButton}
            aria-label={
              historyOpen ? t('chat.toggle-sidebar-close-aria') : t('chat.toggle-sidebar-open-aria')
            }
            aria-expanded={historyOpen}
          >
            <History className="h-5 w-5" aria-hidden="true" />
          </Button>
          <div className="min-w-0 flex-1 px-1">
            <h1 className="truncate text-base font-semibold leading-tight">
              {activeId && conversation ? conversation.title : t('chat.smart-qa-title')}
            </h1>
            {!activeId && (
              <p className="hidden truncate text-xs text-muted-foreground sm:block">
                {t('chat.smart-qa-subtitle')}
              </p>
            )}
          </div>
          {hasRefs && (
            <Button
              variant="ghost"
              onClick={() => togglePanel('refs')}
              className={cn(headerButton, openPanel === 'refs' && 'bg-primary/10 text-primary')}
              aria-label={t('chat.drawer-toggle-aria')}
              aria-expanded={openPanel === 'refs'}
            >
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
          {conversation && (
            <Button
              variant="ghost"
              onClick={() => togglePanel('settings')}
              className={cn(headerButton, openPanel === 'settings' && 'bg-primary/10 text-primary')}
              aria-label={
                openPanel === 'settings'
                  ? t('chat.hide-settings-aria')
                  : t('chat.show-settings-aria')
              }
              aria-expanded={openPanel === 'settings'}
            >
              <Settings className="h-5 w-5" aria-hidden="true" />
            </Button>
          )}
        </header>

        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            {loading ? (
              <div className="flex flex-1 items-center justify-center" role="status">
                <Loader2
                  className="h-8 w-8 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="sr-only">{t('chat.loading-conversation')}</span>
              </div>
            ) : loadError ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
                <AlertCircle className="h-10 w-10 text-destructive" aria-hidden="true" />
                <p className="text-center text-sm text-destructive" role="alert">
                  {t('chat.load-failed')}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => openChat(target, true)} className="h-11 cursor-pointer">
                    {t('chat.retry')}
                  </Button>
                  <Button variant="outline" onClick={startNewChat} className="h-11 cursor-pointer">
                    {t('chat.back-to-new')}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div
                  ref={scrollRef}
                  className="mx-auto min-h-0 w-full max-w-4xl flex-1 space-y-6 overflow-y-auto overscroll-contain px-3 py-4 md:px-6"
                  role="log"
                  aria-label={t('chat.messages-area-aria')}
                >
                  <MessageList
                    messages={messages}
                    sending={sending}
                    onAsk={messages.length === 0 && !subject ? fillInput : send}
                    articleTitle={initialArticle?.title || subject?.title}
                    summaryOnly={guide?.basis === 'summary'}
                  />
                </div>
                <Composer
                  value={sending ? '' : input}
                  onChange={changeInput}
                  onSend={() => send(input)}
                  sending={sending}
                  failed={failed}
                  onDismissError={() => setFailed(null)}
                  inputRef={inputRef}
                />
              </>
            )}
          </div>
          {panelInline && openPanel === 'refs' && references('w-[360px] flex-shrink-0 border-l')}
          {panelInline && openPanel === 'settings' && settings('w-64 flex-shrink-0 border-l')}
        </div>
      </div>

      <SidePanel
        open={!historyInline && drawer === 'history'}
        onClose={() => setDrawer(null)}
        side="left"
        title={t('chat.history-title')}
        closeLabel={t('chat.close-panel')}
      >
        {history('flex-1')}
      </SidePanel>
      <SidePanel
        open={!panelInline && drawer === 'refs' && hasRefs}
        onClose={() => setDrawer(null)}
        side="right"
        title={t('chat.contextual-drawer-title')}
        closeLabel={t('chat.close-panel')}
      >
        {references('flex-1', true)}
      </SidePanel>
      <SidePanel
        open={!panelInline && drawer === 'settings' && Boolean(conversation)}
        onClose={() => setDrawer(null)}
        side="right"
        title={t('chat.settings-title')}
        closeLabel={t('chat.close-panel')}
      >
        {settings('flex-1', true)}
      </SidePanel>
    </div>
  );
}
