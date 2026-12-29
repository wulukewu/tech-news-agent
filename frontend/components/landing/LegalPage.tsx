'use client';

import { PublicNavbar } from '@/components/PublicNavbar';
import { Footer } from './Footer';
import { useI18n } from '@/contexts/I18nContext';

const ISSUES_URL = 'https://github.com/wulukewu/tech-news-agent/issues';

export function LegalPage({
  doc,
  sections,
}: {
  doc: 'privacy' | 'terms';
  sections: readonly string[];
}) {
  const { t } = useI18n();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <PublicNavbar showBackButton />
      <main
        id="main-content"
        tabIndex={-1}
        className="container mx-auto max-w-2xl flex-1 scroll-mt-18 px-4 py-8"
      >
        <h1 className="text-3xl font-bold">{t(`legal.${doc}.title`)}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('legal.updated')}</p>
        <p className="mt-4 leading-relaxed">{t(`legal.${doc}.intro`)}</p>
        {sections.map((section) => (
          <section key={section} className="mt-8">
            <h2 className="text-lg font-semibold">{t(`legal.${doc}.${section}.title` as any)}</h2>
            <p className="mt-2 whitespace-pre-line leading-relaxed text-muted-foreground">
              {t(`legal.${doc}.${section}.body` as any)}
            </p>
          </section>
        ))}
        <a
          href={ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-8 inline-flex min-h-11 items-center break-all text-primary underline"
        >
          {t('legal.issues-link')}
        </a>
      </main>
      <Footer />
    </div>
  );
}
