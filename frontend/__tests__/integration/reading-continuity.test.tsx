import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import ReadingListPage from '@/app/(protected)/reading-list/page';
import { ReadingSessionProvider, useReadingSession } from '@/contexts/ReadingSession';
import { RecommendationsPanel } from '@/features/recommendations/components/RecommendationsPanel';
import { getRecommendations } from '@/features/recommendations/services/recommendationApi';
import { fetchReadingGuide } from '@/lib/api/articles';
import { getConversationMessages } from '@/lib/api/conversations';
import { fetchReadingList } from '@/lib/api/readingList';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/readingList');
vi.mock('@/lib/api/articles', () => ({ fetchReadingGuide: vi.fn() }));
vi.mock('@/lib/api/conversations', () => ({ getConversationMessages: vi.fn() }));
vi.mock('@/features/recommendations/services/recommendationApi', () => ({
  getRecommendations: vi.fn(),
}));

const saved = {
  articleId: 'article-1',
  title: 'Small charts',
  url: 'https://example.org/article',
  category: 'Python',
  addedAt: '2026-12-29',
  updatedAt: '2026-12-29',
  rating: null,
  status: 'Unread' as const,
};
const page = { page: 1, pageSize: 20, hasNextPage: false, items: [saved], totalCount: 1 };

function Ask() {
  const session = useReadingSession();
  return (
    <button
      onClick={() => {
        session.drafts.set('new', 'Private draft');
        session.rememberQuestion(saved.articleId, 'thread-1', 'Is a plugin required?');
      }}
    >
      Ask
    </button>
  );
}

describe('From discovery to the reading list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchReadingList).mockResolvedValue(page);
    vi.mocked(getRecommendations).mockResolvedValue({
      recommendations: [],
      totalCount: 0,
      hasSufficientData: false,
      minRatingsRequired: 3,
      userRatingCount: 0,
    });
  });

  it('sends a new reader to articles, but sends an unrated collection to ratings', async () => {
    vi.mocked(fetchReadingList).mockResolvedValueOnce({ ...page, items: [], totalCount: 0 });
    const panel = <RecommendationsPanel onAnalyze={vi.fn()} />;
    const first = render(panel);
    expect(await screen.findByRole('link', { name: 'Browse Articles' })).toHaveAttribute(
      'href',
      '/articles'
    );
    first.unmount();
    render(panel);
    expect(await screen.findByRole('link', { name: 'Rate in reading list' })).toHaveAttribute(
      'href',
      '/reading-list?status=all'
    );
  });

  it('retries a failed reading list check without assuming that it is empty', async () => {
    vi.mocked(fetchReadingList).mockRejectedValueOnce(new Error('Offline'));
    render(<RecommendationsPanel onAnalyze={vi.fn()} />);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('link', { name: 'Rate in reading list' })).toBeVisible();
    expect(getRecommendations).toHaveBeenCalledOnce();
  });

  it('reads a saved article inline and starts a question with the article ID', async () => {
    vi.mocked(fetchReadingGuide).mockResolvedValue({
      basis: 'full',
      verdict: 'Plot values',
      points: ['Use the extension'],
      prerequisites: [],
      audience: null,
      section: null,
      section_reason: null,
    });
    render(<ReadingListPage />);
    const title = await screen.findByRole('button', { name: saved.title });
    expect(fetchReadingGuide).not.toHaveBeenCalled();
    fireEvent.click(title);
    expect(await screen.findByText('Use the extension')).toBeVisible();
    expect(fetchReadingGuide).toHaveBeenCalledWith(saved.articleId);
    expect(screen.getByRole('link', { name: 'Read original' })).toHaveAttribute('href', saved.url);
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this article' }));
    expect(push).toHaveBeenCalledWith('/chat?articleId=article-1&articleTitle=Small+charts');
  });

  it('keeps private text in the tab and restores only an owned bookmark after a reload', async () => {
    const list = (userId: string) => (
      <ReadingSessionProvider userId={userId}>
        <ReadingListPage />
      </ReadingSessionProvider>
    );
    const view = render(
      <ReadingSessionProvider userId="one">
        <Ask />
      </ReadingSessionProvider>
    );
    fireEvent.click(screen.getByText('Ask'));
    view.rerender(list('one'));
    expect(await screen.findByRole('link', { name: /Is a plugin required/ })).toHaveAttribute(
      'href',
      '/chat/thread-1'
    );
    expect(getConversationMessages).not.toHaveBeenCalled();
    const stored = localStorage.getItem('reading-bookmarks:one');
    expect(JSON.parse(stored ?? '[]')).toEqual([
      { articleId: saved.articleId, conversationId: 'thread-1' },
    ]);
    view.rerender(list('two'));
    expect(screen.queryByText('Is a plugin required?')).toBeNull();
    expect(getConversationMessages).not.toHaveBeenCalled();
    vi.mocked(getConversationMessages).mockResolvedValueOnce([
      {
        id: 'u1',
        role: 'user',
        content: 'Does it support dates?',
        platform: 'web',
        conversation_id: 'thread-1',
        created_at: saved.addedAt,
      },
    ]);
    view.rerender(list('one'));
    await waitFor(() => expect(screen.getByText('Does it support dates?')).toBeVisible());
    expect(getConversationMessages).toHaveBeenCalledWith('thread-1', {
      limit: 2,
      ascending: false,
    });
  });
});
