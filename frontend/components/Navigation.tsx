'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Bell,
  BookMarked,
  Brain,
  ChevronDown,
  Home,
  Lightbulb,
  LogOut,
  Menu,
  MessageSquare,
  Network,
  Newspaper,
  Rss,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/hooks/useAuth';
import { useUser } from '@/contexts/UserContext';
import { useI18n } from '@/contexts/I18nContext';
import { getPendingRemindersCount } from '@/lib/api/reminders';
import type { TranslationKey } from '@/types/i18n';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ThemeCycleToggle } from '@/components/ThemeCycleToggle';
import { LanguageToggle } from '@/components/LanguageToggle';
import { Logo } from '@/components/Logo';
import { UserMenu } from '@/components/UserMenu';
import { cn } from '@/lib/utils';
import { toast } from '@/lib/toast';

interface NavLink {
  href: string;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  labelKey: TranslationKey;
  children: NavLink[];
}

const navItems: (NavLink | NavGroup)[] = [
  { href: '/app/today', labelKey: 'nav.today', icon: Home },
  { href: '/app/articles', labelKey: 'nav.articles', icon: Newspaper },
  { href: '/app/reading-list', labelKey: 'nav.reading-list', icon: BookMarked },
  { href: '/app/subscriptions', labelKey: 'nav.subscriptions', icon: Rss },
  { href: '/app/chat', labelKey: 'nav.chat', icon: MessageSquare },
  {
    labelKey: 'nav.learning',
    children: [
      { href: '/app/learning', labelKey: 'nav.learning-path', icon: Brain },
      { href: '/app/knowledge-graph', labelKey: 'nav.knowledge-graph', icon: Network },
    ],
  },
  { href: '/app/insights', labelKey: 'nav.insights', icon: Lightbulb },
];

const desktopItemClass =
  'relative flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const activeClass = 'bg-accent font-semibold text-primary';
const idleClass = 'text-foreground hover:bg-muted';
const desktopActiveClass =
  'font-semibold text-foreground after:absolute after:inset-x-3 after:bottom-1 after:h-[3px] after:rounded-full after:bg-signal-gradient';
const desktopIdleClass = 'text-muted-foreground hover:bg-muted hover:text-foreground';

export function Navigation() {
  const { logout } = useAuth();
  const { user } = useUser();
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    if (!user) return;
    const load = () => getPendingRemindersCount().then(setPendingCount);
    load();
    const interval = setInterval(load, 60_000);
    return () => clearInterval(interval);
  }, [user]);

  useEffect(() => {
    setIsDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!isDrawerOpen || !window.matchMedia) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => desktop.matches && setIsDrawerOpen(false);
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, [isDrawerOpen]);

  const handleLogout = async () => {
    try {
      await logout();
      toast.success(t('success.logout'));
    } catch {
      toast.error(t('errors.logout-failed'));
    }
  };

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');

  const drawerLink = ({ href, labelKey, icon: Icon }: NavLink) => (
    <Link
      key={href}
      href={href}
      onClick={() => setIsDrawerOpen(false)}
      aria-current={isActive(href) ? 'page' : undefined}
      className={cn(
        'flex min-h-[48px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isActive(href) ? activeClass : idleClass
      )}
    >
      <Icon className="h-5 w-5 flex-shrink-0" />
      {t(labelKey)}
    </Link>
  );

  return (
    <nav className="w-full" aria-label={t('nav.main-menu')}>
      <div className="flex h-16 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 xl:gap-6">
          <Link
            href="/"
            className="flex min-h-[44px] min-w-[44px] flex-shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Tech News Agent"
          >
            <Logo size={28} showText={true} textClassName="hidden xl:inline text-xl" />
          </Link>

          <div className="hidden items-center gap-1 lg:flex">
            {navItems.map((item) =>
              'children' in item ? (
                <DropdownMenu key={item.labelKey}>
                  <DropdownMenuTrigger
                    className={cn(
                      desktopItemClass,
                      item.children.some((child) => isActive(child.href))
                        ? desktopActiveClass
                        : desktopIdleClass
                    )}
                  >
                    {t(item.labelKey)}
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-48">
                    {item.children.map(({ href, labelKey, icon: Icon }) => (
                      <DropdownMenuItem key={href} asChild className="min-h-[44px] cursor-pointer">
                        <Link href={href} aria-current={isActive(href) ? 'page' : undefined}>
                          <Icon className="mr-2 h-4 w-4" />
                          {t(labelKey)}
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive(item.href) ? 'page' : undefined}
                  className={cn(
                    desktopItemClass,
                    isActive(item.href) ? desktopActiveClass : desktopIdleClass
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              )
            )}
          </div>
        </div>

        <div className="flex flex-shrink-0 items-center gap-1">
          <LanguageToggle className="hidden h-11 w-11 lg:inline-flex" />
          <ThemeCycleToggle className="hidden h-11 w-11 lg:inline-flex" />

          {user && (
            <Link
              href="/app/reminders"
              aria-label={
                pendingCount > 0
                  ? t('nav.reminders-pending', { count: pendingCount })
                  : t('nav.reminders')
              }
              aria-current={isActive('/app/reminders') ? 'page' : undefined}
              className={cn(
                'relative flex h-11 w-11 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive('/app/reminders') ? activeClass : idleClass
              )}
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {pendingCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground"
                >
                  {pendingCount > 9 ? '9+' : pendingCount}
                </span>
              )}
            </Link>
          )}

          {user && <UserMenu />}

          <Dialog.Root open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
            <Dialog.Trigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 lg:hidden"
                aria-label={t('nav.open-menu')}
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </Button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/50 lg:hidden" />
              <Dialog.Content
                aria-describedby={undefined}
                className="fixed bottom-0 left-0 top-0 z-[101] flex w-[280px] flex-col border-r bg-background shadow-xl animate-in slide-in-from-left duration-200 lg:hidden"
              >
                <div className="flex flex-shrink-0 items-center border-b p-2 pl-4">
                  <Dialog.Title className="mr-auto text-sm font-semibold">
                    {t('nav.main-menu')}
                  </Dialog.Title>
                  <LanguageToggle className="h-11 w-11" />
                  <ThemeCycleToggle className="h-11 w-11" />
                  <Dialog.Close asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11"
                      aria-label={t('nav.close-menu')}
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  </Dialog.Close>
                </div>

                <div className="flex-1 space-y-1 overflow-y-auto p-2">
                  {navItems.map((item) =>
                    'children' in item ? (
                      <div key={item.labelKey} role="group" aria-label={t(item.labelKey)}>
                        <p className="px-3 py-2 text-xs font-semibold text-muted-foreground">
                          {t(item.labelKey)}
                        </p>
                        <div className="space-y-1 pl-3">{item.children.map(drawerLink)}</div>
                      </div>
                    ) : (
                      drawerLink(item)
                    )
                  )}
                  {user && (
                    <div className="border-t pt-2">
                      {drawerLink({
                        href: '/app/settings',
                        labelKey: 'nav.settings',
                        icon: Settings,
                      })}
                    </div>
                  )}
                </div>

                {user && (
                  <div className="flex-shrink-0 border-t p-4">
                    <p className="mb-2 truncate text-sm text-muted-foreground">{user.username}</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setIsDrawerOpen(false);
                        handleLogout();
                      }}
                      className="min-h-[44px] w-full justify-start"
                    >
                      <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
                      {t('nav.logout')}
                    </Button>
                  </div>
                )}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </nav>
  );
}
