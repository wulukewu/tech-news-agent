'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookMarked, Home, MessageSquare, Newspaper } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

const ITEMS = [
  { href: '/today', labelKey: 'nav.today', icon: Home },
  { href: '/articles', labelKey: 'nav.articles', icon: Newspaper },
  { href: '/chat', labelKey: 'nav.chat', icon: MessageSquare },
  { href: '/reading-list', labelKey: 'nav.reading-list', icon: BookMarked },
] as const;

/** An open conversation needs the bottom of the screen for typing. */
export function hasBottomNav(pathname: string): boolean {
  return !pathname.startsWith('/chat/') || pathname === '/chat/conversations';
}

/** The pages used most, one thumb away on phones and tablets */
export function BottomNav() {
  const pathname = usePathname() ?? '';
  const { t } = useI18n();
  const under = (href?: string) => !!href && (pathname === href || pathname.startsWith(`${href}/`));

  if (!hasBottomNav(pathname)) return null;

  return (
    <nav
      aria-label={t('nav.bottom-menu')}
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {ITEMS.map((item) => {
          const active = under(item.href);
          const Icon = item.icon;
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-14 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  active
                    ? 'font-bold text-primary before:absolute before:top-0 before:h-0.5 before:w-8 before:rounded-full before:bg-signal-gradient'
                    : 'text-muted-foreground'
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="max-w-full truncate px-1">{t(item.labelKey)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
