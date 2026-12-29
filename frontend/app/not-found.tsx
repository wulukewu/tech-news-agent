'use client';

import Link from 'next/link';
import { useI18n } from '@/contexts/I18nContext';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  const { t } = useI18n();

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center"
    >
      <p className="text-6xl font-bold text-muted-foreground">404</p>
      <h1 className="text-2xl font-semibold">{t('pages-404.title')}</h1>
      <p className="max-w-md text-muted-foreground">{t('pages-404.description')}</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button asChild className="h-11">
          <Link href="/">{t('pages-404.back-to-home')}</Link>
        </Button>
        <Button asChild variant="outline" className="h-11">
          <Link href="/articles">{t('pages-404.explore-news')}</Link>
        </Button>
      </div>
    </main>
  );
}
