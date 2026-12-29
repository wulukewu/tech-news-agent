import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import TodayPage from '@/app/(protected)/today/page';
import { fetchToday } from '@/lib/api/articles';
import { fetchDiscovery, forget, reactToArticle, remember } from '@/lib/api/discovery';
import { batchUnsubscribe } from '@/lib/api/feeds';
import { dismissAlert, fetchStack, fetchStackNames, saveStack } from '@/lib/api/stack';
import type { TodayPick } from '@/types/article';
import type { StackItem } from '@/types/stack';

const { push, params } = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/today',
  useSearchParams: () => params,
}));
vi.mock('@/lib/api/articles', () => ({ fetchToday: vi.fn(), fetchReadingGuide: vi.fn() }));
vi.mock('@/lib/api/stack', () => ({
  fetchStack: vi.fn(),
  saveStack: vi.fn(),
  dismissAlert: vi.fn().mockResolvedValue(undefined),
  fetchStackNames: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/api/feeds', () => ({ fetchFeeds: vi.fn(), batchUnsubscribe: vi.fn() }));
vi.mock('@/lib/api/discovery', async (original) => ({
  ...(await original<typeof import('@/lib/api/discovery')>()),
  fetchDiscovery: vi.fn(),
  remember: vi.fn(),
  forget: vi.fn(),
  reactToArticle: vi.fn(),
}));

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

const K3S: StackItem = {
  name: 'k3s',
  known: true,
  latest: 'v1.37',
  alerts: [],
  articles: [],
};
const stackSetup = () =>
  screen.findByRole('button', { name: 'Add what you use to see what affects you' });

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
    params.delete('digest');
    vi.mocked(fetchDiscovery).mockResolvedValue({
      memories: [],
      feedback: [],
      learning_enabled: true,
    });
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

  it('shows the picks with their reasons and links to the full list', async () => {
    render(<TodayPage />);
    expect(await screen.findByText('Article 1')).toBeInTheDocument();
    expect(screen.getByText('Related to your learning goal: Rust')).toBeInTheDocument();
    expect(screen.getByText('You have saved 4 articles like this')).toBeInTheDocument();
    expect(screen.getByText(/9 new articles in the past 2 days/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all articles' })).toHaveAttribute(
      'href',
      '/articles'
    );
  });

  it('keeps setup accessible when there is no lead article', async () => {
    vi.mocked(fetchStack).mockResolvedValue([]);
    vi.mocked(fetchToday).mockResolvedValue({ articles: [], total: 0, days: 7 });
    render(<TodayPage />);
    expect(await screen.findByText('Nothing new lately')).toBeInTheDocument();
    expect(await stackSetup()).toBeVisible();
  });

  it('prioritizes topics without cancelling any subscriptions', async () => {
    render(<TodayPage />);
    const save = await screen.findByRole('button', { name: 'Prioritize these topics' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'AI and machine learning' }));
    fireEvent.click(save);
    await waitFor(() => expect(remember).toHaveBeenCalledWith([{ kind: 'topic', term: 'ai' }]));
    expect(batchUnsubscribe).not.toHaveBeenCalled();
    await waitFor(() => expect(fetchToday).toHaveBeenCalledTimes(2));
  });

  it('does not ask again after "Keep everything"', async () => {
    const { unmount } = render(<TodayPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep everything' }));
    unmount();
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(screen.queryByText('What do you want to read about?')).not.toBeInTheDocument();
  });

  it('can correct a chat memory, remove a term and undo a signal', async () => {
    vi.mocked(fetchDiscovery).mockResolvedValue({
      memories: [{ id: 'm1', kind: 'interest', term: 'Rust', origin: 'chat', expires_at: null }],
      feedback: [{ article_id: 'a2', title: 'AI report', category: 'AI', reaction: 'less' }],
      learning_enabled: true,
    });
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(screen.queryByText('What do you want to read about?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discovery memory' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change how I use Rust' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'watch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    await waitFor(() =>
      expect(remember).toHaveBeenCalledWith([{ kind: 'watch', term: 'Rust' }], 'web')
    );
    const remove = screen.getByRole('button', { name: 'Forget Rust' });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    await waitFor(() => expect(forget).toHaveBeenCalledWith('m1'));
    fireEvent.click(screen.getByText('Recent feedback (1)'));
    const undo = screen.getByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toBeEnabled());
    fireEvent.click(undo);
    await waitFor(() => expect(reactToArticle).toHaveBeenCalledWith('a2', null));
  });

  it('previews pasted interests locally and submits only the deduplicated names', async () => {
    render(<TodayPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Discovery memory' }));
    fireEvent.change(await screen.findByLabelText('Topics or technology names'), {
      target: { value: '- Rust\n- C++、rust、Ｒｕｓｔ' },
    });
    expect(remember).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 names' }));
    await waitFor(() =>
      expect(remember).toHaveBeenCalledWith(
        [
          { kind: 'interest', term: 'Rust' },
          { kind: 'interest', term: 'C++' },
        ],
        'import'
      )
    );
  });

  it('keeps the draft on save failure and ties validation to the input', async () => {
    vi.mocked(remember).mockRejectedValueOnce(new Error('offline'));
    render(<TodayPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Discovery memory' }));
    const input = await screen.findByLabelText('Topics or technology names');
    fireEvent.change(input, { target: { value: 'https://example.com/notes' } });
    expect(input).toHaveAccessibleDescription(/Leave out links/);
    const save = screen.getByRole('button', { name: 'Remember this' });
    expect(save).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Self-hosting' } });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(input).toHaveValue('Self-hosting');
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('explains how to make room without discarding a rejected import', async () => {
    vi.mocked(remember).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
    render(<TodayPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Discovery memory' }));
    const input = await screen.findByLabelText('Topics or technology names');
    fireEvent.change(input, { target: { value: 'Rust, Go' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import 2 names' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('64 memories');
    expect(input).toHaveValue('Rust, Go');
  });

  it('reopens the delivered IDs instead of using today’s seen list and accepts feedback', async () => {
    params.append('digest', '1');
    params.append('digest', '2');
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(fetchToday).toHaveBeenCalledWith([], ['1', '2']);
    expect(fetchStack).not.toHaveBeenCalled();
    expect(localStorage.getItem('today-shown:test-user-id')).toBeNull();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Already know' }))[1]);
    await waitFor(() => expect(reactToArticle).toHaveBeenCalledWith('2', 'skip'));
  });

  it('still lets a reader skip stories and undo earlier feedback while learning is paused', async () => {
    vi.mocked(fetchDiscovery).mockResolvedValue({
      memories: [],
      feedback: [{ article_id: 'a2', title: 'AI report', category: 'AI', reaction: 'less' }],
      learning_enabled: false,
    });
    render(<TodayPage />);
    const [skip] = await screen.findAllByRole('button', { name: 'Already know' });
    expect(screen.queryByRole('button', { name: 'More like this' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Less like this' })).toBeNull();
    fireEvent.click(skip);
    await waitFor(() => expect(reactToArticle).toHaveBeenCalledWith('1', 'skip'));
    fireEvent.click(screen.getByRole('button', { name: 'Discovery memory' }));
    fireEvent.click(await screen.findByText('Recent feedback (1)'));
    expect(screen.getByText(/Learning is off/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(reactToArticle).toHaveBeenCalledWith('a2', null));
  });

  it('keeps a failed vote actionable without claiming success', async () => {
    vi.mocked(reactToArticle).mockRejectedValueOnce(new Error('offline'));
    render(<TodayPage />);
    const [button] = await screen.findAllByRole('button', { name: 'More like this' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the lead and its guide before optional setup, even on a slow stack request', async () => {
    const pending = Promise.withResolvers<StackItem[]>();
    vi.mocked(fetchStack).mockReturnValue(pending.promise);
    render(<TodayPage />);
    const lead = await screen.findByText('Article 1');
    const [guide] = screen.getAllByRole('button', { name: 'AI guide' });
    pending.resolve([]);
    const setup = await stackSetup();
    expect(lead).toAppearBefore(setup);
    expect(guide).toAppearBefore(setup);
    expect(setup).toAppearBefore(screen.getByText('Article 2'));
    expect(setup).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Add a technology')).not.toBeInTheDocument();
    expect(fetchStackNames).not.toHaveBeenCalled();
    expect(await screen.findByText('What do you want to read about?')).toBeVisible();
  });

  it('opens setup by keyboard and discards only the unsaved changes on cancel', async () => {
    const user = userEvent.setup();
    vi.mocked(fetchStack).mockResolvedValue([]);
    render(<TodayPage />);
    const setup = await stackSetup();
    setup.focus();
    await user.keyboard('{Enter}');
    expect(setup).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(screen.getByLabelText('Add a technology')).toHaveFocus();
    await user.keyboard('Docker');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(saveStack).not.toHaveBeenCalled();
    expect(setup).toHaveFocus();
    expect(setup).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard(' ');
    expect(screen.getByLabelText('Add a technology')).toHaveValue('');
  });

  it('saves what was typed, also without pressing Add', async () => {
    vi.mocked(fetchStack).mockResolvedValue([]);
    vi.mocked(saveStack).mockResolvedValue([PROXMOX]);
    render(<TodayPage />);
    fireEvent.click(await stackSetup());
    fireEvent.click(await screen.findByRole('button', { name: 'Docker' }));
    fireEvent.change(screen.getByLabelText('Add a technology'), {
      target: { value: 'Proxmox VE 8, docker、k3s' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(vi.mocked(saveStack).mock.calls[0][0]).toEqual(['Docker', 'Proxmox VE 8', 'k3s'])
    );
    const alert = await screen.findByRole('link', { name: /reached end of support on 2026-08-31/ });
    expect(alert).toHaveAttribute('href', 'https://example.com/eol');
    expect(alert).toAppearBefore(screen.getByText('Article 1'));
    expect(screen.queryByLabelText('Add a technology')).not.toBeInTheDocument();
  });

  it('folds routine status into versions and sources without hiding the edit action', async () => {
    render(<TodayPage />);
    const details = await screen.findByText('Versions and sources');
    expect(details).toAppearAfter(screen.getByText('Article 1'));
    expect(screen.getByText(/No support deadlines/)).not.toBeVisible();
    const edit = screen.getByRole('button', { name: 'Edit' });
    expect(edit).toBeVisible();
    fireEvent.click(details);
    expect(screen.getByText(/No support deadlines/)).toBeVisible();
    expect(screen.getByText('Latest versions: k3s (v1.37)')).toBeVisible();
    fireEvent.click(edit);
    expect(screen.getByRole('button', { name: 'Remove k3s' })).toBeVisible();
  });

  it('shows every exploited flaw above the lead before expanding other alerts', async () => {
    vi.mocked(fetchStack).mockResolvedValue([
      PROXMOX,
      {
        ...K3S,
        alerts: ['CVE-A', 'CVE-B'].map((id) => ({
          ...PROXMOX.alerts[0],
          id,
          label: id,
          kind: 'exploited',
          supported: [],
        })),
      },
    ]);
    render(<TodayPage />);
    const lead = await screen.findByText('Article 1');
    expect(await screen.findByText(/CVE-A is being exploited/)).toAppearBefore(lead);
    expect(screen.getByText(/CVE-B is being exploited/)).toAppearBefore(lead);
    expect(screen.queryByText(/reached end of support/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 more' }));
    expect(screen.getByText(/reached end of support/)).toAppearBefore(lead);
  });

  it('tells the server which picks were shown on an earlier day', async () => {
    localStorage.setItem('today-shown:other', JSON.stringify({ unrelated: '2020-01-01' }));
    localStorage.setItem('today-shown:test-user-id', JSON.stringify({ old: '2020-01-01' }));
    render(<TodayPage />);
    await screen.findByText('Article 1');
    expect(fetchToday).toHaveBeenCalledWith(['old']);
    const shown = JSON.parse(localStorage.getItem('today-shown:test-user-id') ?? '{}');
    expect(Object.keys(shown).sort()).toEqual(['1', '2', '3']);
  });

  it('puts away what has been dealt with, and can bring it back', async () => {
    vi.mocked(fetchStack).mockResolvedValue([PROXMOX]);
    render(<TodayPage />);
    expect(await screen.findByText(/Still supported: 9/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Got it/ }));
    expect(await screen.findByText('Nothing new.')).not.toBeVisible();
    expect(screen.queryByText(/Still supported: 9/)).not.toBeInTheDocument();
    expect(dismissAlert).toHaveBeenCalledWith('pve|eol|8', true);
    fireEvent.click(screen.getByRole('button', { name: '1 dealt with' }));
    fireEvent.click(screen.getByRole('button', { name: /^Put back/ }));
    await waitFor(() => expect(dismissAlert).toHaveBeenLastCalledWith('pve|eol|8', false));
  });
});
