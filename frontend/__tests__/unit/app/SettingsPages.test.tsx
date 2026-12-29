import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AccountPage from '@/app/(protected)/settings/account/page';
import PreferencesPage from '@/app/(protected)/settings/preferences/page';
import RemindersSettingsPage from '@/app/(protected)/settings/reminders/page';
import { ReadingSessionProvider } from '@/contexts/ReadingSession';
import { getPreferenceSummary, updatePreferenceSummary } from '@/lib/api/proactive-learning';
import type { ReminderSettings } from '@/lib/api/reminders';

vi.mock('@/contexts/UserContext', () => ({
  useUser: () => ({ user: { id: 'alice', discordId: '123' } }),
}));
vi.mock('@/lib/api/client', () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({
      data: { reading_list_count: 3, articles_read_count: 1, subscriptions_count: 5 },
    }),
  },
}));
vi.mock('@/lib/api/reminders', () => ({
  getReminderSettings: async () => ({
    reminder_enabled: true,
    reminder_on_add: true,
    reminder_on_rate: true,
    reminder_cooldown_hours: 6,
  }),
  updateReminderSettings: async (settings: ReminderSettings) => settings,
}));
vi.mock('@/lib/api/proactive-learning', () => ({
  getPendingConversations: async () => ({ conversations: [] }),
  getPreferences: async () => ({ category_weights: { Cloud: 0.75, Security: 0.4 } }),
  getLearningSettings: async () => ({
    learning_enabled: true,
    max_weekly_conversations: 3,
    conversations_this_week: 0,
  }),
  getPreferenceSummary: vi.fn(),
  updatePreferenceSummary: vi.fn().mockResolvedValue(undefined),
}));

function renderSettings(page: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(page, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

it('links each reading statistic to the matching list filter', async () => {
  renderSettings(<AccountPage />);
  expect(await screen.findByRole('link', { name: /Articles read\s*1/ })).toHaveAttribute(
    'href',
    '/reading-list?status=read'
  );
  expect(screen.getByRole('link', { name: /Reading\s*3/ })).toHaveAttribute(
    'href',
    '/reading-list?status=all'
  );
});

it('names the focusable reminder thumb and reads its interval including no limit', async () => {
  const user = userEvent.setup();
  renderSettings(<RemindersSettingsPage />);
  const thumb = await screen.findByRole('slider', { name: 'Reminder Interval' });
  expect(thumb).toHaveAccessibleDescription('Minimum time between two reminders');
  expect(thumb).toHaveAttribute('aria-valuetext', '6 hours');
  thumb.focus();
  await user.keyboard('{Home}');
  expect(thumb).toHaveAttribute('aria-valuenow', '0');
  expect(thumb).toHaveAttribute('aria-valuetext', 'No limit');
});

const summaryFromServer = (value: string) => ({
  preference_summary: value,
  summary_updated_at: null,
  category_weights: {},
});
const summaryField = () => screen.findByRole('textbox', { name: 'Preference Summary' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

const preferencesFor = (userId: string) => (
  <ReadingSessionProvider userId={userId}>
    <PreferencesPage />
  </ReadingSessionProvider>
);

function openPreferences() {
  const { rerender } = renderSettings(preferencesFor('alice'));
  return (userId = 'alice') => {
    rerender(<ReadingSessionProvider userId="alice">{null}</ReadingSessionProvider>);
    rerender(preferencesFor(userId));
    return summaryField();
  };
}

describe('PreferencesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getPreferenceSummary).mockResolvedValue(summaryFromServer('Saved interests'));
  });

  it('names each weight by category and exposes the percentage', async () => {
    openPreferences();
    expect(
      await screen.findByRole('progressbar', { name: 'Cloud', value: { now: 75 } })
    ).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Security', value: { now: 40 } })).toBeVisible();
  });

  it('reloads fresh server data until the reader edits the summary', async () => {
    const revisit = openPreferences();
    expect(await summaryField()).toHaveValue('Saved interests');
    vi.mocked(getPreferenceSummary).mockResolvedValueOnce(summaryFromServer('Updated elsewhere'));
    expect(await revisit()).toHaveValue('Updated elsewhere');
  });

  it.each(['New interests', ''])(
    'restores the unsaved value %j only in the same session',
    async (value) => {
      const revisit = openPreferences();
      fireEvent.change(await summaryField(), { target: { value } });
      expect(await revisit()).toHaveValue(value);
      expect(await revisit('bob')).toHaveValue('Saved interests');
    }
  );

  it('keeps a failed save for retry and clears the draft after success', async () => {
    vi.mocked(updatePreferenceSummary).mockRejectedValueOnce(new Error('Offline'));
    const revisit = openPreferences();
    fireEvent.change(await summaryField(), { target: { value: 'Cloud' } });
    save();
    await screen.findByRole('button', { name: 'Save' });
    expect(await revisit()).toHaveValue('Cloud');
    save();
    await screen.findByRole('button', { name: 'Save' });
    expect(updatePreferenceSummary).toHaveBeenLastCalledWith('Cloud');
    vi.mocked(getPreferenceSummary).mockResolvedValueOnce(summaryFromServer('After saving'));
    expect(await revisit()).toHaveValue('After saving');
  });

  it('keeps edits made while an earlier save was pending', async () => {
    const pending = Promise.withResolvers<void>();
    vi.mocked(updatePreferenceSummary).mockReturnValueOnce(pending.promise);
    const revisit = openPreferences();
    const field = await summaryField();
    fireEvent.change(field, { target: { value: 'Cloud' } });
    save();
    fireEvent.change(field, { target: { value: 'Cloud and security' } });
    await act(async () => pending.resolve());
    expect(await revisit()).toHaveValue('Cloud and security');
  });

  it('does not replace the current draft with a late load from another account', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof summaryFromServer>>();
    vi.mocked(getPreferenceSummary).mockReturnValueOnce(pending.promise);
    const { rerender } = renderSettings(preferencesFor('alice'));
    rerender(preferencesFor('bob'));
    fireEvent.change(await summaryField(), { target: { value: 'Bob draft' } });
    await act(async () => pending.resolve(summaryFromServer('Alice saved')));
    expect(await summaryField()).toHaveValue('Bob draft');
  });

  it('keeps the saved value if a reload started before the save completed', async () => {
    const saving = Promise.withResolvers<void>();
    const loading = Promise.withResolvers<ReturnType<typeof summaryFromServer>>();
    vi.mocked(updatePreferenceSummary).mockReturnValueOnce(saving.promise);
    const revisit = openPreferences();
    fireEvent.change(await summaryField(), { target: { value: 'Cloud' } });
    save();
    vi.mocked(getPreferenceSummary).mockReturnValueOnce(loading.promise);
    const field = revisit();
    await act(async () => saving.resolve());
    await act(async () => loading.resolve(summaryFromServer('Stale data')));
    expect(await field).toHaveValue('Cloud');
  });
});
