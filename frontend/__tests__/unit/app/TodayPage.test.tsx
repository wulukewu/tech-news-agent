import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import TodayPage from '@/app/app/today/page';
import { fetchToday } from '@/lib/api/articles';
import { batchUnsubscribe, fetchFeeds } from '@/lib/api/feeds';
import type { TodayPick } from '@/types/article';
import type { Feed } from '@/types/feed';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/app/today',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/articles', () => ({ fetchToday: vi.fn(), fetchReadingGuide: vi.fn() }));
vi.mock('@/lib/api/feeds', () => ({ fetchFeeds: vi.fn(), batchUnsubscribe: vi.fn() }));

const pick = (id: string, extra: Partial<TodayPick> = {}): TodayPick => ({
  id,
  title: `Article ${id}`,
  url: 'https://example.com',
  feedName: 'Feed',
  category: 'AI & Machine Learning',
  publishedAt: null,
  tinkeringIndex: 3,
  aiSummary: 'Summary',
  isInReadingList: false,
  reason: null,
  ...extra,
});
const feed = (id: string, category: string, is_subscribed = true) =>
  ({ id, name: id, url: '', category, is_subscribed }) as Feed;

const FEEDS = [
  feed('ai', 'AI & Machine Learning'),
  feed('sec', 'Cybersecurity & InfoSec'),
  feed('mine', 'My own category'),
];

describe('TodayPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(fetchFeeds).mockResolvedValue(FEEDS);
    vi.mocked(fetchToday).mockResolvedValue({
      articles: [
        pick('1', { reason: { kind: 'goal', value: 'Rust', count: null } }),
        pick('2', { reason: { kind: 'saved', value: 'AI', count: 4 } }),
        pick('3'),
      ],
      total: 9,
      days: 1,
    });
  });

  it('shows the picks with their reasons and what is left', async () => {
    render(<TodayPage />);
    expect(await screen.findByText('Article 1')).toBeInTheDocument();
    expect(screen.getByText('Related to your learning goal: Rust')).toBeInTheDocument();
    expect(screen.getByText('You have saved 4 articles like this')).toBeInTheDocument();
    expect(screen.getByText(/9 new articles in the past 24 hours/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Want more? 6 other articles' })).toHaveAttribute(
      'href',
      '/app/articles'
    );
  });

  it('says so when there is nothing new', async () => {
    vi.mocked(fetchToday).mockResolvedValue({ articles: [], total: 0, days: 7 });
    render(<TodayPage />);
    expect(await screen.findByText('Nothing new lately')).toBeInTheDocument();
  });

  it('keeps the chosen topics and sources it cannot place', async () => {
    vi.mocked(batchUnsubscribe).mockResolvedValue({} as never);
    render(<TodayPage />);
    const save = await screen.findByRole('button', { name: 'Only these topics' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'AI and machine learning' }));
    fireEvent.click(save);
    await waitFor(() => expect(batchUnsubscribe).toHaveBeenCalledWith(['sec']));
    expect(await screen.findByText(/2 sources kept/)).toBeInTheDocument();
  });

  it('does not ask again after "Keep everything"', async () => {
    const { unmount } = render(<TodayPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep everything' }));
    unmount();
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(screen.queryByText('What do you want to read about?')).not.toBeInTheDocument();
  });

  it('does not ask people who already chose their sources', async () => {
    vi.mocked(fetchFeeds).mockResolvedValue([...FEEDS, feed('x', 'Official Updates', false)]);
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(screen.queryByText('What do you want to read about?')).not.toBeInTheDocument();
  });
});
