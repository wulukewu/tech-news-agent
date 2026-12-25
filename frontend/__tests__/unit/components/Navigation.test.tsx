import { renderWithProviders as render } from '@/__tests__/utils/test-utils';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Navigation } from '@/components/Navigation';
import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockUsePathname = vi.fn(() => '/app/articles');
vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() })),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('next/link', async () => {
  const { forwardRef } = await import('react');
  // Radix menu items need the ref to manage focus.
  const MockLink = forwardRef<HTMLAnchorElement, any>(({ children, href, ...props }, ref) => (
    <a ref={ref} href={href} {...props}>
      {children}
    </a>
  ));
  MockLink.displayName = 'MockLink';
  return { default: MockLink };
});

const mockLogout = vi.fn();
vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    logout: mockLogout,
    isAuthenticated: true,
    loading: false,
    login: vi.fn(),
    checkAuth: vi.fn(),
  }),
}));

describe('Navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePathname.mockReturnValue('/app/articles');
  });

  const openDrawer = () => fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));

  it('should show the main destinations in order, without reminders', () => {
    render(<Navigation />);
    openDrawer();
    const hrefs = Array.from(screen.getByRole('dialog').querySelectorAll('a'))
      .map((link) => link.getAttribute('href'))
      .filter((href) => href !== '/app/settings');
    expect(hrefs).toEqual([
      '/app/today',
      '/app/articles',
      '/app/chat',
      '/app/reading-list',
      '/app/subscriptions',
      '/app/learning',
      '/app/knowledge-graph',
      '/app/insights',
    ]);
  });

  it('should display application name', () => {
    render(<Navigation />);
    expect(screen.getByText('Tech News Agent')).toBeInTheDocument();
  });

  it('should group learning pages under a keyboard-operable menu', async () => {
    const user = userEvent.setup();
    render(<Navigation />);
    const trigger = screen.getByRole('button', { name: 'More' });
    trigger.focus();
    await user.keyboard('{Enter}');
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.getAttribute('href'))).toEqual([
      '/app/learning',
      '/app/knowledge-graph',
      '/app/insights',
    ]);
    await waitFor(() => expect(screen.getAllByRole('menuitem')[0]).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('should close the drawer on Escape and return focus to the menu button', async () => {
    const user = userEvent.setup();
    render(<Navigation />);
    const button = screen.getByRole('button', { name: 'Open menu' });
    await user.click(button);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('should close drawer when close button is clicked', () => {
    render(<Navigation />);
    openDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
