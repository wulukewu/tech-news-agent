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
  beforeEach(() => pathname.mockReturnValue('/articles'));

  it('marks the page being viewed', () => {
    pathname.mockReturnValue('/reading-list');
    render(<BottomNav />);
    const current = screen.getAllByRole('link').filter((a) => a.hasAttribute('aria-current'));
    expect(current.map((a) => a.getAttribute('href'))).toEqual(['/reading-list']);
  });

  it.each([
    ['/chat', true],
    ['/chat/123', false],
    ['/chat/conversations', true],
  ])('on %s is shown: %s', (path, shown) => {
    pathname.mockReturnValue(path);
    render(<BottomNav />);
    expect(screen.queryAllByRole('navigation')).toHaveLength(shown ? 1 : 0);
  });
});
