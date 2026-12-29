import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import SubscriptionsPage from '@/app/(protected)/subscriptions/page';
import { downloadOPML, parseOPML } from '@/features/subscriptions/utils/opml';
import { addCustomFeed, fetchFeeds } from '@/lib/api/feeds';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import type { Feed } from '@/types/feed';

vi.mock('@/lib/hooks/useMediaQuery', () => ({ useMediaQuery: vi.fn() }));
vi.mock('@/lib/api/feeds', () => ({
  fetchFeeds: vi.fn(),
  addCustomFeed: vi.fn(),
  previewFeed: vi.fn(),
}));
vi.mock('@/features/subscriptions/utils/opml', async (original) => ({
  ...(await original<typeof import('@/features/subscriptions/utils/opml')>()),
  downloadOPML: vi.fn(),
}));

const feeds: Feed[] = [
  {
    id: '1',
    name: 'Simon Willison',
    category: 'Python',
    url: 'https://example.com/python',
    is_subscribed: true,
  },
  {
    id: '2',
    name: 'Cloud News',
    category: 'Cloud',
    url: 'https://example.com/cloud',
    is_subscribed: true,
  },
  {
    id: '3',
    name: 'Rust News',
    category: 'Tools',
    url: 'https://example.com/rust',
    is_subscribed: false,
  },
];

describe('SubscriptionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useMediaQuery).mockReturnValue(false);
    vi.mocked(fetchFeeds).mockResolvedValue(feeds);
  });

  it('puts add and search before mobile management and exports all subscriptions while filtered', async () => {
    const user = userEvent.setup();
    render(<SubscriptionsPage />);
    const add = await screen.findByRole('button', { name: 'Add RSS feed' });
    const search = screen.getByRole('searchbox', { name: 'Search by feed name, category or URL' });
    const manage = screen.getByRole('button', { name: 'Manage' });
    expect(add).toAppearBefore(search);
    expect(search).toAppearBefore(manage);
    expect(manage).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /OPML/ })).not.toBeInTheDocument();

    await user.type(search, 'Simon');
    expect(screen.getByText('Simon Willison')).toBeVisible();
    expect(screen.queryByText('Cloud News')).not.toBeInTheDocument();
    await user.tab();
    expect(manage).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(manage).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Export OPML' })).toHaveFocus();
    await user.keyboard(' ');
    const [xml] = vi.mocked(downloadOPML).mock.calls[0];
    expect(parseOPML(xml).map((entry) => entry.text)).toEqual(['Simon Willison', 'Cloud News']);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Import OPML' })).toHaveFocus();
    await user.click(manage);
    expect(screen.queryByRole('button', { name: /OPML/ })).not.toBeInTheDocument();
    expect(search).toHaveValue('Simon');
  });

  it('returns focus to Import after preview and adds the feed only on confirmation', async () => {
    const user = userEvent.setup();
    render(<SubscriptionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Manage' }));
    const button = screen.getByRole('button', { name: 'Import OPML' });
    const input = screen.getByLabelText('Import OPML');
    const file = new File(
      ['<opml><body><outline text="News" xmlUrl="https://example.com/rss"/></body></opml>'],
      'sources.opml'
    );
    await user.upload(input, file);
    expect(await screen.findByRole('dialog', { name: 'Confirm OPML Import' })).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
    expect(addCustomFeed).not.toHaveBeenCalled();

    await user.upload(input, file);
    await user.click(await screen.findByRole('button', { name: 'Confirm Import 1 Feeds' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 added, 0 failed');
    expect(addCustomFeed).toHaveBeenCalledWith('https://example.com/rss', 'News', undefined);
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('keeps import and export one click away on desktop', async () => {
    vi.mocked(useMediaQuery).mockReturnValue(true);
    render(<SubscriptionsPage />);
    expect(await screen.findByRole('button', { name: 'Export OPML' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Import OPML' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Manage' })).not.toBeInTheDocument();
  });
});
