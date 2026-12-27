import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProtectedLayout from '@/app/(protected)/layout';
import { AuthProvider } from '@/contexts/AuthContext';
import { checkAuthStatus } from '@/lib/api/auth';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => window.location.pathname,
}));
vi.mock('@/lib/api/auth', () => ({ checkAuthStatus: vi.fn() }));
vi.mock('@/components/Navigation', () => ({ Navigation: () => null }));
vi.mock('@/components/BottomNav', () => ({ BottomNav: () => null, hasBottomNav: () => false }));
vi.mock('@/components/layout', () => ({
  AppLayout: ({ children }: { children: React.ReactNode }) => children,
  DocumentTitle: () => null,
}));

function open(path: string) {
  window.history.replaceState(null, '', path);
  render(
    <AuthProvider>
      <ProtectedLayout>Private page</ProtectedLayout>
    </AuthProvider>
  );
}

describe('Protected pages', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.clearAllMocks();
  });

  it('waits for login before showing content and preserves a filtered link', async () => {
    vi.mocked(checkAuthStatus).mockRejectedValueOnce(new Error('No session'));
    const path = '/articles?category=AI&category=Cloud&q=C%2B%2B#results';
    open(path);
    expect(screen.queryByText('Private page')).toBeNull();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(`/login?redirect=${encodeURIComponent(path)}`)
    );
    expect(screen.queryByText('Private page')).toBeNull();
  });

  it('retains the current digest after a session expires, without competing redirects', async () => {
    vi.mocked(checkAuthStatus).mockResolvedValueOnce({ id: 'reader', discordId: '123' });
    const path = '/today?digest=second&digest=first';
    open(path);
    await screen.findByText('Private page');
    act(() => {
      window.dispatchEvent(new Event('unauthorized'));
    });
    expect(screen.queryByText('Private page')).toBeNull();
    expect(replace).toHaveBeenCalledExactlyOnceWith(`/login?redirect=${encodeURIComponent(path)}`);
  });
});
