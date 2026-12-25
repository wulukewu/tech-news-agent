import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import TodayPage from '@/app/app/today/page';
import { fetchToday } from '@/lib/api/articles';
import { batchUnsubscribe, fetchFeeds } from '@/lib/api/feeds';
import { dismissAlert, fetchStack, saveStack } from '@/lib/api/stack';
import type { TodayPick } from '@/types/article';
import type { Feed } from '@/types/feed';
import type { StackItem } from '@/types/stack';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/app/today',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/articles', () => ({ fetchToday: vi.fn(), fetchReadingGuide: vi.fn() }));
vi.mock('@/lib/api/stack', () => ({
  fetchStack: vi.fn(),
  saveStack: vi.fn(),
  dismissAlert: vi.fn().mockResolvedValue(undefined),
  fetchStackNames: vi.fn().mockResolvedValue([]),
}));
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

const K3S: StackItem = {
  name: 'k3s',
  known: true,
  latest: 'v1.37',
  alerts: [],
  articles: [],
};
const PROXMOX: StackItem = {
  name: 'Proxmox VE 8',
  known: true,
  latest: '9.3',
  alerts: [
    {
      id: 'pve|eol|8',
      kind: 'eol',
      label: '8',
      date: '2026-08-31',
      url: 'https://example.com/eol',
      major: false,
      supported: ['9'],
      also: [],
      dismissed: false,
    },
  ],
  articles: [],
};

describe('TodayPage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.mocked(fetchFeeds).mockResolvedValue(FEEDS);
    vi.mocked(fetchStack).mockResolvedValue([K3S]);
    vi.mocked(fetchToday).mockResolvedValue({
      articles: [
        pick('1', { reason: { kind: 'goal', value: 'Rust', count: null } }),
        pick('2', { reason: { kind: 'saved', value: 'AI', count: 4 } }),
        pick('3'),
      ],
      total: 9,
      days: 2,
    });
  });

  it('shows the picks with their reasons and what is left', async () => {
    render(<TodayPage />);
    expect(await screen.findByText('Article 1')).toBeInTheDocument();
    expect(screen.getByText('Related to your learning goal: Rust')).toBeInTheDocument();
    expect(screen.getByText('You have saved 4 articles like this')).toBeInTheDocument();
    expect(screen.getByText(/9 new articles in the past 2 days/)).toBeInTheDocument();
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

  it('asks what people run before anything else, and only once', async () => {
    vi.mocked(fetchStack).mockResolvedValue([]);
    const { unmount } = render(<TodayPage />);
    expect(await screen.findByText('What do you use?')).toBeInTheDocument();
    expect(screen.queryByText('What do you want to read about?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('What do you want to read about?')).toBeInTheDocument();
    unmount();
    render(<TodayPage />);
    expect(
      await screen.findByRole('button', { name: 'Add what you use to see what affects you' })
    ).toBeInTheDocument();
  });

  it('saves what was typed, also without pressing Add', async () => {
    vi.mocked(fetchStack).mockResolvedValue([]);
    vi.mocked(saveStack).mockResolvedValue([PROXMOX]);
    render(<TodayPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Docker' }));
    fireEvent.change(screen.getByLabelText('Add a technology'), {
      target: { value: 'Proxmox VE 8, docker、k3s' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(vi.mocked(saveStack).mock.calls[0][0]).toEqual(['Docker', 'Proxmox VE 8', 'k3s'])
    );
    expect(
      await screen.findByRole('link', { name: /reached end of support on 2026-08-31/ })
    ).toHaveAttribute('href', 'https://example.com/eol');
  });

  it('says plainly when nothing changed', async () => {
    render(<TodayPage />);
    expect(await screen.findByText(/No support deadlines/)).toBeInTheDocument();
    expect(screen.getByText('Latest versions: k3s (v1.37)')).toBeInTheDocument();
  });

  it('tells the server which picks were shown on an earlier day', async () => {
    localStorage.setItem('today-shown', JSON.stringify({ old: '2020-01-01' }));
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(fetchToday).toHaveBeenCalledWith(['old']);
    const shown = JSON.parse(localStorage.getItem('today-shown') ?? '{}');
    expect(Object.keys(shown).sort()).toEqual(['1', '2', '3']);
  });

  it('puts away what has been dealt with, and can bring it back', async () => {
    vi.mocked(fetchStack).mockResolvedValue([PROXMOX]);
    render(<TodayPage />);
    expect(await screen.findByText(/Still supported: 9/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Got it/ }));
    expect(await screen.findByText('Nothing new.')).toBeInTheDocument();
    expect(dismissAlert).toHaveBeenCalledWith('pve|eol|8', true);
    fireEvent.click(screen.getByRole('button', { name: '1 dealt with' }));
    fireEvent.click(screen.getByRole('button', { name: /^Put back/ }));
    await waitFor(() => expect(dismissAlert).toHaveBeenLastCalledWith('pve|eol|8', false));
  });
});
