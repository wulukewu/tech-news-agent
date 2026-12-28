import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as renderBare, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { ChatShell } from '@/components/chat/ChatShell';
import { apiClient } from '@/lib/api/client';
import { articleKeys } from '@/lib/hooks/useArticles';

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
  usePathname: () => '/chat',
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

const render = (ui: ReactElement, client = new QueryClient()) =>
  renderBare(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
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
    expect(window.location.pathname).toBe('/chat/c1');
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

describe('ChatShell opened from an article', () => {
  it('shows the article the previous page had loaded without waiting for the server', () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => {}));
    const client = new QueryClient();
    client.setQueryData([...articleKeys.today(), 'u1', []], {
      articles: [{ id: 'a1', title: 'Known article', url: 'https://x.test', aiSummary: 'Summary' }],
    });
    render(<ChatShell initialId={null} initialArticleId="a1" initialArticleTitle="T" />, client);
    expect(screen.getByText('Known article')).toBeInTheDocument();
    expect(screen.getByText('Summary')).toBeInTheDocument();
  });
});
