import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { ChatShell } from '@/components/chat/ChatShell';
import { apiClient } from '@/lib/api/client';
import { safeRedirect } from '@/lib/utils/safe-redirect';

vi.mock('@/contexts/I18nContext', () => ({
  useI18n: () => ({
    t: (key: string, values?: { minutes?: number }) =>
      values?.minutes ? `${key} ${JSON.stringify(values)}` : key,
    locale: 'en-US',
    isLoading: false,
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/app/chat',
}));
vi.mock('@/lib/api/client', () => ({ apiClient: { post: vi.fn(), get: vi.fn() } }));
const refreshDiscovery = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hooks/useDiscovery', () => ({ useRefreshDiscovery: () => refreshDiscovery }));
vi.mock('@/lib/api/conversations', () => ({
  getConversations: vi.fn().mockResolvedValue({ items: [], has_next: false }),
  getConversation: vi.fn().mockRejectedValue(new Error('not needed')),
  getConversationMessages: vi.fn(),
  exportConversation: vi.fn(),
  updateConversation: vi.fn(),
}));

const post = vi.mocked(apiClient.post);
const input = () => screen.getByLabelText('chat.qa-input-label') as HTMLInputElement;
const submit = () => fireEvent.submit(input().closest('form')!);

describe('ChatShell sending', () => {
  beforeEach(() => {
    post.mockReset();
    refreshDiscovery.mockReset();
  });

  it('keeps the typed question and reuses the conversation on retry', async () => {
    post
      .mockResolvedValueOnce({ data: { data: { conversation_id: 'c1' } } })
      .mockRejectedValue(new Error('500'));
    render(<ChatShell initialId={null} />);

    fireEvent.change(input(), { target: { value: 'my question' } });
    submit();

    await screen.findByText('chat.send-failed');
    expect(input().value).toBe('my question');

    submit();
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls[2][0]).toBe('/api/qa/conversations/c1/continue');
  });

  it('refreshes picks and memory when a chat instruction is saved', async () => {
    post.mockResolvedValueOnce({
      data: {
        data: {
          conversation_id: 'c1',
          query_result: {
            intent: 'preference',
            insights: ['Watching releases: Rust'],
            articles: [],
          },
        },
      },
    });
    render(<ChatShell initialId={null} />);
    fireEvent.change(input(), { target: { value: 'Track Rust releases' } });
    submit();
    await screen.findByText('Watching releases: Rust');
    expect(refreshDiscovery).toHaveBeenCalledOnce();
  });

  it('says when the AI quota comes back', async () => {
    const details = [{ field: 'retry_after_seconds', message: '840' }];
    const response = { status: 503, data: { details } } as AxiosResponse;
    post.mockRejectedValue(new AxiosError('503', undefined, undefined, undefined, response));
    render(<ChatShell initialId={null} />);

    fireEvent.change(input(), { target: { value: 'my question' } });
    submit();

    await screen.findByText('chat.ai-busy {"minutes":14}');
    expect(input().value).toBe('my question');
  });

  it('fills the input from a suggestion without sending it', () => {
    render(<ChatShell initialId={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'chat.example-ai' }));
    expect(input().value).toBe('chat.example-ai');
    expect(post).not.toHaveBeenCalled();
  });
});

describe('safeRedirect', () => {
  it('only allows in-site paths', () => {
    expect(safeRedirect('/app/chat?x=1')).toBe('/app/chat?x=1');
    for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', null]) {
      expect(safeRedirect(bad)).toBe('/app/today');
    }
  });
});
