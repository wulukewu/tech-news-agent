'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { ReadingGuide } from '@/types/article';

interface Bookmark {
  articleId: string;
  conversationId: string;
  question?: string;
}

const MAX_BOOKMARKS = 20;

// 重新整理後只保留編號。草稿和問題原文只留在登入中的分頁。
function loadBookmarks(key: string): Bookmark[] {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(entries)) return [];
    return entries
      .filter(
        (entry) =>
          typeof entry?.articleId === 'string' &&
          typeof entry.conversationId === 'string' &&
          /^[\w-]+$/.test(entry.conversationId)
      )
      .slice(0, MAX_BOOKMARKS)
      .map(({ articleId, conversationId }) => ({ articleId, conversationId }));
  } catch {
    return [];
  }
}

function createSession(userId?: string) {
  const key = userId && `reading-bookmarks:${userId}`;
  const drafts = new Map<string, string>();
  let bookmarks = key ? loadBookmarks(key) : [];
  const listeners = new Set<() => void>();
  const save = (next: Bookmark[]) => {
    bookmarks = next.slice(0, MAX_BOOKMARKS);
    listeners.forEach((notify) => notify());
    if (!key) return;
    try {
      const links = bookmarks.map(({ articleId, conversationId }) => ({
        articleId,
        conversationId,
      }));
      localStorage.setItem(key, JSON.stringify(links));
    } catch {
      // 瀏覽器禁止儲存時，分頁內仍可接續閱讀。
    }
  };

  return {
    userId,
    drafts,
    // 從其他頁面重開對話時，先等待尚未送完的問題。
    pendingSends: new Map<string, Promise<unknown>>(),
    openGuides: new Map<string, { articleId: string; guide?: ReadingGuide }>(),
    getBookmarks: () => bookmarks,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    articleForConversation: (id: string) =>
      bookmarks.find((b) => b.conversationId === id)?.articleId,
    rememberQuestion(articleId: string, conversationId: string, question: string) {
      save([
        { articleId, conversationId, question },
        ...bookmarks.filter(
          (b) => b.articleId !== articleId && b.conversationId !== conversationId
        ),
      ]);
    },
    forgetConversation(id: string) {
      drafts.delete(`chat:${id}`);
      save(bookmarks.filter((b) => b.conversationId !== id));
    },
  };
}

const ReadingSession = createContext<ReturnType<typeof createSession> | null>(null);

export function ReadingSessionProvider({
  userId,
  children,
}: {
  userId?: string;
  children: ReactNode;
}) {
  const session = useMemo(() => createSession(userId), [userId]);
  return <ReadingSession.Provider value={session}>{children}</ReadingSession.Provider>;
}

export function useReadingSession() {
  const session = useContext(ReadingSession);
  // 單獨使用的卡片不共用閱讀歷史。
  return useMemo(() => session ?? createSession(), [session]);
}
