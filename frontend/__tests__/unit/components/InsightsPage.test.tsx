import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import InsightsPage from '@/app/(protected)/insights/page';

vi.mock('@/lib/api/weekly-insights', () => {
  const trend = (name: string, current: number, previous: number) => ({
    name,
    domain: 'ai_ml',
    current_count: current,
    previous_count: previous,
    momentum: 0,
    direction: 'stable',
  });
  return {
    generateWeeklyInsights: vi.fn(),
    getInsightsById: vi.fn(),
    getInsightsJob: vi.fn().mockResolvedValue(null),
    getInsightsHistory: vi.fn().mockResolvedValue({ reports: [], page: 1, page_size: 5 }),
    getLatestInsights: vi.fn().mockResolvedValue({
      id: 'r1',
      period_start: '2026-05-01T00:00:00Z',
      period_end: '2026-05-08T00:00:00Z',
      created_at: '2026-05-08T00:00:00Z',
      article_count: 12,
      executive_summary: '',
      trends: [trend('Rust', 3, 1), trend('Llm', 9, 14)],
      trend_data: [],
      clusters: [
        {
          name: 'Llm',
          article_count: 9,
          strength: 1,
          top_keywords: [],
          top_articles: [{ id: 'a1', title: 'Inside an LLM', url: 'https://example.com' }],
        },
      ],
      missed_articles: [],
    }),
  };
});

describe('InsightsPage', () => {
  it('lists each topic once, largest first, with its change and articles', async () => {
    render(<InsightsPage />);
    const topic = await screen.findByRole('button', { name: /LLM/ });
    const rows = screen.getAllByRole('listitem');

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('LLM');
    expect(rows[0]).toHaveTextContent('5');
    expect(rows[1]).toHaveTextContent('Rust');
    expect(within(rows[1]).queryByRole('button')).not.toBeInTheDocument();

    fireEvent.click(topic);
    expect(screen.getByRole('link', { name: 'Inside an LLM' })).toBeInTheDocument();
  });
});
