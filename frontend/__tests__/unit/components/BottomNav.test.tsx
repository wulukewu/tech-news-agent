import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import { BottomNav } from '@/components/BottomNav';

const pathname = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => pathname(),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('BottomNav', () => {
  beforeEach(() => pathname.mockReturnValue('/app/articles'));

  it('marks the page being viewed', () => {
    pathname.mockReturnValue('/app/reading-list');
    render(<BottomNav />);
    const current = screen.getAllByRole('link').filter((a) => a.hasAttribute('aria-current'));
    expect(current.map((a) => a.getAttribute('href'))).toEqual(['/app/reading-list']);
  });

  it('counts the knowledge graph as learning', () => {
    pathname.mockReturnValue('/app/knowledge-graph/devops');
    render(<BottomNav />);
    expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/app/learning');
  });

  it.each([
    ['/app/chat', false],
    ['/app/chat/123', false],
    ['/app/chat/conversations', true],
  ])('on %s is shown: %s', (path, shown) => {
    pathname.mockReturnValue(path);
    render(<BottomNav />);
    expect(screen.queryAllByRole('navigation')).toHaveLength(shown ? 1 : 0);
  });
});
