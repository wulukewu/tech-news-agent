import { renderWithProviders as render, screen, fireEvent } from '@/__tests__/utils/test-utils';
import { ArticleCard } from '@/components/ArticleCard';
import { ReadingSessionProvider } from '@/contexts/ReadingSession';
import type { Article, ReadingGuide } from '@/types/article';

describe('ArticleCard', () => {
  const mockArticle: Article = {
    id: 'article-1',
    title: 'Test Article Title',
    url: 'https://example.com/article',
    feedName: 'Tech Blog',
    category: 'Technology',
    publishedAt: new Date('2024-01-01').toISOString(),
    tinkeringIndex: 4,
    isInReadingList: false,
    aiSummary:
      'This is a test article summary that is quite long and should be expandable when it exceeds 200 characters. '.repeat(
        3
      ),
  };

  it('should display article information', () => {
    render(<ArticleCard article={mockArticle} />);

    expect(screen.getByText('Test Article Title')).toBeInTheDocument();
    expect(screen.getByText('Tech Blog')).toBeInTheDocument();
    expect(screen.getByText('Technology')).toBeInTheDocument();
  });

  it('should render article title as a link', () => {
    render(<ArticleCard article={mockArticle} />);

    const link = screen.getByRole('link', { name: /test article title/i });
    expect(link).toHaveAttribute('href', 'https://example.com/article');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('should display tinkering index as stars', () => {
    render(<ArticleCard article={mockArticle} />);

    // Should have aria-label for tinkering index
    const tinkeringBadge = screen.getByLabelText(/depth: 4 \/ 5/i);
    expect(tinkeringBadge).toBeInTheDocument();
  });

  it('should expand AI summary when "Read more" is clicked', () => {
    render(<ArticleCard article={mockArticle} />);

    // Initially, summary should be clamped (mobile uses line-clamp-2)
    const summary = screen.getByText(/this is a test article summary/i);
    expect(summary).toHaveClass('line-clamp-2');

    // Click "Read more"
    const readMoreButton = screen.getByRole('button', { name: /expand/i });
    fireEvent.click(readMoreButton);

    // Summary should no longer be clamped
    expect(summary).not.toHaveClass('line-clamp-2');

    // Button text should change to "Show less"
    expect(screen.getByRole('button', { name: /collapse/i })).toBeInTheDocument();
  });

  it('should not show "Read more" for short summaries', () => {
    const shortArticle = {
      ...mockArticle,
      aiSummary: 'Short summary',
    };
    render(<ArticleCard article={shortArticle} />);

    expect(screen.queryByRole('button', { name: /expand/i })).not.toBeInTheDocument();
  });

  it('should display "Add to Reading List" button', () => {
    render(<ArticleCard article={mockArticle} />);

    const addButton = screen.getByRole('button', {
      name: /add to reading list/i,
    });
    expect(addButton).toBeInTheDocument();
  });

  it('should handle missing published date', () => {
    const articleWithoutDate = {
      ...mockArticle,
      publishedAt: null,
    };
    render(<ArticleCard article={articleWithoutDate} />);

    expect(screen.getByText(/recently added/i)).toBeInTheDocument();
  });

  describe('with a reading guide', () => {
    const guide: ReadingGuide = {
      basis: 'full',
      verdict: 'The verdict',
      points: ['First point'],
      prerequisites: [],
      audience: null,
      section: null,
      section_reason: null,
    };
    const article = { ...mockArticle, readingGuide: guide };

    it.each(['mobile', 'desktop', 'lead', 'pick'] as const)(
      'opens the guide from the title and keeps the original one click away (%s)',
      (layout) => {
        render(<ArticleCard article={article} layout={layout} showAnalysisButton />);

        const title = screen.getByRole('button', { name: 'Test Article Title' });
        expect(title).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(title);
        expect(screen.getByText('First point')).toBeInTheDocument();
        expect(title).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('button', { name: 'AI guide' })).toHaveAttribute(
          'aria-expanded',
          'true'
        );
        for (const link of screen.getAllByRole('link', { name: /read original/i })) {
          expect(link).toHaveAttribute('href', mockArticle.url);
          expect(link).toHaveAttribute('target', '_blank');
        }

        fireEvent.click(title);
        expect(screen.queryByText('First point')).not.toBeInTheDocument();
      }
    );

    it('opens a quick scan in place and restores it when returning to the same article', () => {
      const onAnalyze = vi.fn();
      const page = (id?: string) => (
        <ReadingSessionProvider userId="reader">
          {id && (
            <ArticleCard
              article={{ ...article, id }}
              layout="compact"
              showAnalysisButton
              onAnalyze={onAnalyze}
            />
          )}
        </ReadingSessionProvider>
      );
      const { rerender } = render(page(article.id));
      fireEvent.click(screen.getByRole('button', { name: article.title }));
      expect(screen.getByText('The verdict')).toBeVisible();
      expect(screen.getByRole('link', { name: 'Read original' })).toHaveAttribute(
        'href',
        article.url
      );
      fireEvent.click(screen.getByRole('button', { name: 'Ask about this article' }));
      expect(onAnalyze).toHaveBeenCalledWith(article.id);
      rerender(page());
      rerender(page('other'));
      expect(screen.queryByText('First point')).toBeNull();
      rerender(page());
      rerender(page(article.id));
      expect(screen.getByText('First point')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: article.title }));
      rerender(page());
      rerender(page(article.id));
      expect(screen.queryByText('First point')).toBeNull();
    });

    it.each(['compact', 'pick', 'lead'] as const)(
      'reveals the full summary even with a takeaway (%s)',
      (layout) => {
        const summaryOnly = {
          ...article,
          actionableTakeaway: 'Short tip',
          readingGuide: { ...guide, basis: 'summary' as const, verdict: '' },
        };
        render(<ArticleCard article={summaryOnly} layout={layout} showAnalysisButton />);
        fireEvent.click(screen.getByRole('button', { name: article.title }));
        const text = screen.getByText(/this is a test article summary/i);
        expect(text).not.toHaveClass('line-clamp-2');
        expect(text).not.toHaveClass('line-clamp-3');
      }
    );
  });
});
