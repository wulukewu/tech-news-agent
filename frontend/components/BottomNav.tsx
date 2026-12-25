'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookMarked, Brain, Lightbulb, MessageSquare, Newspaper } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

const ITEMS = [
  { href: '/app/articles', labelKey: 'nav.articles', icon: Newspaper },
  { href: '/app/reading-list', labelKey: 'nav.reading-list', icon: BookMarked },
  { href: '/app/chat', labelKey: 'nav.chat', icon: MessageSquare },
  {
    href: '/app/learning',
    labelKey: 'nav.learning',
    icon: Brain,
    also: '/app/knowledge-graph',
  },
  { href: '/app/insights', labelKey: 'nav.insights', icon: Lightbulb },
] as const;

/** The composer needs the bottom of the screen while a chat is open. */
export function hasBottomNav(pathname: string): boolean {
  return !pathname.startsWith('/app/chat') || pathname.startsWith('/app/chat/conversations');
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
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border/60 bg-background/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {ITEMS.map((item) => {
          const active = under(item.href) || ('also' in item && under(item.also));
          const Icon = item.icon;
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                  active ? 'text-primary' : 'text-muted-foreground'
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
