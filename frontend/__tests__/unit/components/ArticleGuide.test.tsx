import { fireEvent, screen } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { AxiosError, type AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import { ArticleGuide } from '@/components/article-card/ArticleGuide';
import { fetchReadingGuide } from '@/lib/api/articles';
import type { ReadingGuide } from '@/types/article';

vi.mock('@/lib/api/articles', () => ({ fetchReadingGuide: vi.fn() }));

const guide: ReadingGuide = {
  basis: 'full',
  verdict: 'The verdict',
  points: ['First point'],
  prerequisites: [{ term: 'GA', meaning: 'ready for use' }],
  audience: null,
  section: 'How to upgrade',
  section_reason: null,
};
const toggle = () => fireEvent.click(screen.getByRole('button', { name: 'AI guide' }));

describe('ArticleGuide', () => {
  beforeEach(() => {
    vi.mocked(fetchReadingGuide).mockReset();
  });

  it('opens a stored guide without asking the server', () => {
    const onAsk = vi.fn();
    render(<ArticleGuide article={{ id: 'a1', readingGuide: guide }} onAsk={onAsk} />);
    expect(screen.queryByText('First point')).not.toBeInTheDocument();
    toggle();
    expect(screen.getByText('First point')).toBeInTheDocument();
    expect(screen.getByText('How to upgrade')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this article' }));
    expect(onAsk).toHaveBeenCalled();
    expect(fetchReadingGuide).not.toHaveBeenCalled();
  });

  it('reads the article the first time it is opened', async () => {
    vi.mocked(fetchReadingGuide).mockResolvedValue(guide);
    render(<ArticleGuide article={{ id: 'a1' }} />);
    toggle();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await screen.findByText('The verdict')).toBeInTheDocument();
    expect(fetchReadingGuide).toHaveBeenCalledTimes(1);
  });

  it('says when the quota comes back and still allows a question about the article', async () => {
    const onAsk = vi.fn();
    const details = [{ field: 'retry_after_seconds', message: '600' }];
    const response = { status: 503, data: { details } } as AxiosResponse;
    vi.mocked(fetchReadingGuide).mockRejectedValue(
      new AxiosError('503', undefined, undefined, undefined, response)
    );
    render(<ArticleGuide article={{ id: 'a1' }} onAsk={onAsk} />);
    toggle();
    expect(await screen.findByRole('alert')).toHaveTextContent('10 minutes');
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this article' }));
    expect(onAsk).toHaveBeenCalledOnce();
  });

  it('waits for an explicit retry before requesting another guide', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: 2, retryDelay: 0 } },
    });
    vi.mocked(fetchReadingGuide).mockRejectedValueOnce(new Error('Busy')).mockResolvedValue(guide);
    render(<ArticleGuide article={{ id: 'a1' }} />, { queryClient });
    toggle();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(fetchReadingGuide).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    expect(await screen.findByText('First point')).toBeVisible();
    expect(fetchReadingGuide).toHaveBeenCalledTimes(2);
  });

  it('explains in plain words and names the page it also read', () => {
    const linked = { plain: 'Like a stamp for charts', linked_url: 'https://other.example/video' };
    render(<ArticleGuide article={{ id: 'a1', readingGuide: { ...guide, ...linked } }} />);
    toggle();
    expect(screen.getByText('Like a stamp for charts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'other.example' })).toHaveAttribute(
      'href',
      'https://other.example/video'
    );
  });
});
