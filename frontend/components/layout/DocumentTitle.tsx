'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/contexts/I18nContext';
import type { TranslationKey } from '@/types/i18n';

const APP_NAME = 'Tech News Agent';

// Longest prefix first.
const TITLES: [string, TranslationKey][] = [
  ['/app/settings/reminders/history', 'pages.reminders.history.title'],
  ['/app/settings/notifications', 'settings.notifications.title'],
  ['/app/settings/preferences', 'preferences.title'],
  ['/app/settings/reminders', 'pages.reminders.title'],
  ['/app/settings/account', 'settings.account.title'],
  ['/app/settings/appearance', 'pages.appearance.title'],
  ['/app/settings/system-status', 'pages.system-status.title'],
  ['/app/articles', 'nav.articles'],
  ['/app/reading-list', 'nav.reading-list'],
  ['/app/subscriptions', 'nav.subscriptions'],
  ['/app/chat', 'nav.chat'],
  ['/app/learning', 'nav.learning-path'],
  ['/app/knowledge-graph', 'nav.knowledge-graph'],
  ['/app/insights', 'nav.insights'],
  ['/app/reminders', 'nav.reminders'],
  ['/app/recommendations', 'nav.recommendations'],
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
