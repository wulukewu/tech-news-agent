'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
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
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <nav
        className="flex gap-4 overflow-x-auto scrollbar-none border-b"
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
                'flex min-h-[44px] items-center gap-2 whitespace-nowrap border-b-2 px-1 text-sm',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                isActive
                  ? 'border-primary font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {title}
            </Link>
          );
        })}
      </nav>
      <div>{children}</div>
    </div>
  );
}
