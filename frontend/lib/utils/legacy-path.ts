const aliases: Record<string, string> = {
  '/settings': '/settings/notifications',
  '/setting': '/settings/notifications',
  '/profile': '/settings/account',
  '/preferences': '/settings/preferences',
  '/system-status': '/settings/system-status',
  '/analytics': '/settings/account',
  '/settings/analytics': '/settings/account',
  '/settings/reminders/history': '/reminders',
};

/** Normalize a copy of the URL, including bookmarks saved before sign-in. */
export function normalizeLegacyUrl(url: Pick<URL, 'pathname' | 'searchParams'>) {
  const path = url.pathname.replace(/^\/(?:app|dashboard)(?=\/|$)/, '');
  if (path === '/recommendations') {
    url.pathname = '/articles';
    url.searchParams.set('tab', 'recommended');
  } else if (!path || (path === '/' && url.pathname !== '/')) {
    url.pathname = '/today';
  } else {
    url.pathname = aliases[path] ?? path;
  }
}
