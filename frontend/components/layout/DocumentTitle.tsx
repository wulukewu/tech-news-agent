'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/contexts/I18nContext';
import type { TranslationKey } from '@/types/i18n';

const APP_NAME = 'Tech News Agent';

// Longest prefix first.
const TITLES: [string, TranslationKey][] = [
  ['/settings/notifications', 'settings.notifications.title'],
  ['/settings/preferences', 'preferences.title'],
  ['/settings/reminders', 'pages.reminders.title'],
  ['/settings/account', 'settings.account.title'],
  ['/settings/appearance', 'pages.appearance.title'],
  ['/settings/system-status', 'pages.system-status.title'],
  ['/today', 'nav.today'],
  ['/articles', 'nav.articles'],
  ['/reading-list', 'nav.reading-list'],
  ['/subscriptions', 'nav.subscriptions'],
  ['/chat', 'nav.chat'],
  ['/learning', 'nav.learning-path'],
  ['/knowledge-graph', 'nav.knowledge-graph'],
  ['/insights', 'nav.insights'],
  ['/reminders', 'nav.reminders'],
];

export function DocumentTitle() {
  const pathname = usePathname();
  const { t } = useI18n();

  useEffect(() => {
    const match = TITLES.find(
      ([prefix]) => pathname === prefix || pathname?.startsWith(prefix + '/')
    );
    const title = match ? `${t(match[1])} | ${APP_NAME}` : APP_NAME;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    // Next.js re-applies the root metadata title after client navigations.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pathname, t]);

  return null;
}
