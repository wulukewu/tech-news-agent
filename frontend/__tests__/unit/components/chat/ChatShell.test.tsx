import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render as renderBare, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { ChatShell } from '@/components/chat/ChatShell';
import { apiClient } from '@/lib/api/client';
import { articleKeys } from '@/lib/hooks/useArticles';
import {
  getConversation,
  getConversationMessages,
  type ConversationDetail,
} from '@/lib/api/conversations';
import { ReadingSessionProvider } from '@/contexts/ReadingSession';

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
  renderBare(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
const post = vi.mocked(apiClient.post);
const input = () => screen.getByLabelText('chat.qa-input-label') as HTMLInputElement;
const submit = () => fireEvent.submit(screen.getByRole('form', { name: 'chat.qa-form-aria' }));

beforeEach(() => {
  window.history.replaceState(null, '', '/chat');
  post.mockReset();
});

describe('ChatShell sending', () => {
  beforeEach(() => {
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
    window.history.replaceState(null, '', '/chat?articleId=a1&articleTitle=T');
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
    expect(screen.getByRole('heading', { name: 'Known article' })).toBeInTheDocument();
    expect(screen.getByText('Summary')).toBeInTheDocument();
    expect(screen.getByText('chat.article-available')).toBeVisible();
  });

  it('describes the summary without promising quotes or full text', async () => {
    window.history.replaceState(null, '', '/chat?articleId=a1');
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        data: {
          id: 'a1',
          title: 'Release notes',
          url: 'https://example.org/post',
          aiSummary: 'Short version',
          readingGuide: { basis: 'summary', verdict: '', points: [], prerequisites: [] },
        },
      },
    });
    render(<ChatShell initialId={null} initialArticleId="a1" />);
    expect(await screen.findByText('chat.article-summary-only')).toBeVisible();
    expect(screen.queryByText('chat.article-available')).toBeNull();
  });
});

function navigate(path: string) {
  window.history.replaceState(null, '', path);
  fireEvent(window, new PopStateEvent('popstate'));
}

describe('Chat navigation', () => {
  const python: ConversationDetail = {
    id: 'python',
    title: 'Python',
    platform: 'web',
    last_message_at: '2026-12-29',
    message_count: 0,
    tags: [],
    is_favorite: false,
    is_archived: false,
  };
  const docker = { ...python, id: 'docker', title: 'Docker' };
  beforeEach(() => {
    vi.mocked(getConversationMessages).mockResolvedValue([]);
    vi.mocked(getConversation).mockImplementation(async (id) =>
      id === 'python' ? python : docker
    );
  });

  it('ignores an out-of-order load after back and posts to the thread on screen', async () => {
    window.history.replaceState(null, '', '/chat/python');
    render(<ChatShell initialId="python" />);
    await screen.findByRole('heading', { name: 'Python' });
    fireEvent.change(input(), { target: { value: 'Python question' } });
    let finish!: (value: ConversationDetail) => void;
    vi.mocked(getConversation).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    navigate('/chat/docker');
    expect(screen.queryByLabelText('chat.qa-input-label')).toBeNull();
    navigate('/chat/python');
    await screen.findByRole('heading', { name: 'Python' });
    await act(async () => finish(docker));
    expect(screen.getByRole('heading', { name: 'Python' })).toBeVisible();
    expect(input().value).toBe('Python question');
    post.mockResolvedValueOnce({ data: { data: { insights: ['Python answer'], articles: [] } } });
    submit();
    await screen.findByText('Python answer');
    expect(post).toHaveBeenCalledWith(
      '/api/qa/conversations/python/continue',
      { query: 'Python question', article_id: undefined },
      expect.anything()
    );
    navigate('/chat/docker');
    await screen.findByRole('heading', { name: 'Docker' });
    expect(input().value).toBe('');
    navigate('/chat/python');
    await screen.findByRole('heading', { name: 'Python' });
    expect(input().value).toBe('');
  });

  it('keeps a draft across pages but separates article, new chat and signed-in readers', () => {
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => {}));
    const page = (userId: string, visible = true) => (
      <ReadingSessionProvider userId={userId}>
        {visible && <ChatShell initialId={null} />}
      </ReadingSessionProvider>
    );
    const { rerender } = render(page('one'));
    fireEvent.change(input(), { target: { value: 'A general question' } });
    navigate('/chat?articleId=a1&articleTitle=Plugin');
    expect(input().value).toBe('');
    fireEvent.change(input(), { target: { value: 'Which plugin?' } });
    rerender(page('one', false));
    rerender(page('one'));
    expect(input().value).toBe('Which plugin?');
    navigate('/chat');
    expect(input().value).toBe('A general question');
    rerender(page('two'));
    expect(input().value).toBe('');
  });

  it('waits for an unfinished send before reopening the thread and restores a failed draft', async () => {
    window.history.replaceState(null, '', '/chat/python');
    const pending = Promise.withResolvers<AxiosResponse>();
    post.mockReturnValueOnce(pending.promise);
    const view = (visible: boolean) => (
      <ReadingSessionProvider userId="reader">
        {visible && <ChatShell initialId="python" />}
      </ReadingSessionProvider>
    );
    const { rerender } = render(view(true));
    await screen.findByRole('heading', { name: 'Python' });
    fireEvent.change(input(), { target: { value: 'Try this again' } });
    submit();
    rerender(view(false));
    rerender(view(true));
    expect(screen.queryByLabelText('chat.qa-input-label')).toBeNull();
    await act(async () => pending.reject(new Error('offline')));
    await screen.findByRole('heading', { name: 'Python' });
    expect(input().value).toBe('Try this again');
    expect(post).toHaveBeenCalledTimes(1);
  });
});
