import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import LandingPage from '@/app/page';
import LoginPage from '@/app/login/page';
import CallbackPage from '@/app/auth/callback/page';
import PrivacyPolicy from '@/app/privacy/page';
import TermsOfService from '@/app/terms/page';
import NotFound from '@/app/not-found';
import { SkipToMainContent } from '@/components/SkipToMainContent';
import { AuthContext } from '@/contexts/AuthContext';

vi.mock('next/navigation', () => {
  const params = new URLSearchParams('error=access_denied');
  const router = { push: vi.fn(), replace: vi.fn() };
  return { useRouter: () => router, useSearchParams: () => params };
});
vi.mock('@/lib/api/articles', () => ({ fetchPublicRecommendedArticles: async () => [] }));

const guest = {
  isAuthenticated: false,
  loading: false,
  login: vi.fn(),
  logout: vi.fn(),
  checkAuth: vi.fn(),
};

it.each([
  ['/', LandingPage],
  ['/login', LoginPage],
  ['/auth/callback', CallbackPage],
  ['/privacy', PrivacyPolicy],
  ['/terms', TermsOfService],
  ['404', NotFound],
] as const)('gives %s one focusable main target for the skip link', async (_, Page) => {
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={guest}>
      <SkipToMainContent />
      <Page />
    </AuthContext.Provider>
  );

  const main = screen.getByRole('main');
  await within(main).findByRole('heading', { level: 1 });
  await user.tab();
  const link = screen.getByRole('link', { name: 'Skip to main content' });
  expect(link).toHaveFocus();
  expect(link).toHaveAttribute('href', `#${main.id}`);
  expect(main).toHaveAttribute('tabindex', '-1');
  main.focus();
  expect(main).toHaveFocus();
});
