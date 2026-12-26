'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { Page } from '@/components/layout';
import { cn } from '@/lib/utils';
import { Bell, Brain, User, Palette, Monitor, Sparkles } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '';
  const { t } = useI18n();
  const activeRef = useRef<HTMLAnchorElement>(null);

  const settingsNav = [
    { title: t('nav.notifications'), href: '/app/settings/notifications', icon: Bell },
    { title: t('nav.preferences'), href: '/app/settings/preferences', icon: Brain },
    { title: t('nav.reminders'), href: '/app/settings/reminders', icon: Sparkles },
    { title: t('nav.account'), href: '/app/settings/account', icon: User },
    { title: t('nav.appearance'), href: '/app/settings/appearance', icon: Palette },
    { title: t('nav.system-status'), href: '/app/settings/system-status', icon: Monitor },
  ];

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  return (
    <Page className="lg:grid lg:grid-cols-[13rem_minmax(0,46rem)] lg:items-start lg:gap-12 lg:space-y-0">
      <nav
        className="flex gap-5 overflow-x-auto border-b scrollbar-none lg:sticky lg:top-24 lg:flex-col lg:gap-1 lg:rounded-2xl lg:border lg:bg-card lg:p-2"
        aria-label={t('nav.settings')}
      >
        {settingsNav.map(({ title, href, icon: Icon }) => {
          const isActive = pathname === href || pathname.startsWith(href + '/');
          return (
            <Link
              key={href}
              ref={isActive ? activeRef : undefined}
              href={href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-h-[44px] items-center gap-3 whitespace-nowrap border-b-2 text-sm lg:rounded-lg lg:border-b-0 lg:px-3',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                isActive
                  ? 'border-primary font-semibold text-primary lg:bg-primary/10'
                  : 'border-transparent text-muted-foreground hover:text-foreground lg:hover:bg-muted'
              )}
            >
              <Icon className="hidden h-4 w-4 lg:block" aria-hidden="true" />
              {title}
            </Link>
          );
        })}
      </nav>
      <div className="min-w-0">{children}</div>
    </Page>
  );
}
