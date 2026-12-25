'use client';

import Link from 'next/link';
import { Logo } from '@/components/Logo';
import { useI18n } from '@/contexts/I18nContext';
import { Github } from 'lucide-react';

export function Footer() {
  const { t } = useI18n();
  const linkClass = 'inline-flex min-h-11 items-center gap-1.5 hover:text-foreground';

  return (
    <footer className="border-t border-border/60 py-6">
      <div className="container mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-2">
        <div className="flex items-center gap-2">
          <Logo size={24} />
          <span className="font-semibold text-sm">Tech News Agent</span>
          <span className="text-sm text-muted-foreground">© {new Date().getFullYear()}</span>
        </div>

        <nav className="flex flex-wrap items-center justify-center gap-x-6 text-sm text-muted-foreground">
          <a
            href="https://github.com/wulukewu/tech-news-agent"
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            <Github className="h-4 w-4" aria-hidden="true" />
            GitHub
          </a>
          <Link href="/privacy" className={linkClass}>
            {t('legal.privacy.title')}
          </Link>
          <Link href="/terms" className={linkClass}>
            {t('legal.terms.title')}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
