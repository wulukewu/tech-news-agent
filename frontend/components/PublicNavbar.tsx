'use client';

import { Button } from '@/components/ui/button';
import { Logo } from '@/components/Logo';
import { ThemeCycleToggle } from '@/components/ThemeCycleToggle';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { useI18n } from '@/contexts/I18nContext';

interface PublicNavbarProps {
  showBackButton?: boolean;
}

export function PublicNavbar({ showBackButton = false }: PublicNavbarProps) {
  const { isAuthenticated, loading } = useAuth();
  const { t, locale, setLocale } = useI18n();

  return (
    <header className="border-b border-border/60 bg-background/70 backdrop-blur-xl sticky top-0 z-50">
      <div className="mx-auto flex max-w-[79rem] items-center justify-between gap-1 px-3 py-2.5 sm:px-4 lg:px-6">
        {showBackButton ? (
          <Button asChild variant="ghost" className="h-11 px-2">
            <Link href="/">
              <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
              {t('pages.login.back-to-home')}
            </Link>
          </Button>
        ) : (
          <Link
            href="/"
            aria-label="Tech News Agent"
            className="flex min-h-11 min-w-11 items-center gap-1.5 whitespace-nowrap"
          >
            <Logo size={28} />
            <span className="hidden truncate text-sm font-bold xs:inline sm:text-xl">
              Tech News Agent
            </span>
          </Link>
        )}

        <div className="flex items-center gap-1 sm:gap-3">
          {/* The label names the language you switch to, written in that language */}
          <Button
            variant="ghost"
            className="h-11 min-w-11 px-2"
            onClick={() => setLocale(locale === 'zh-TW' ? 'en-US' : 'zh-TW')}
            aria-label={t('language.toggle-language-aria')}
            lang={locale === 'zh-TW' ? 'en' : 'zh-TW'}
          >
            {locale === 'zh-TW' ? 'EN' : '中文'}
          </Button>
          <ThemeCycleToggle className="h-11 w-11" />

          {!loading && !showBackButton && (
            <Button asChild className="h-11 rounded-full px-3 sm:px-5">
              <Link href={isAuthenticated ? '/today' : '/login'}>
                {isAuthenticated ? t('nav.open-app') : t('buttons.login')}
              </Link>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
