'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpenCheck,
  CalendarRange,
  Loader2,
  MessageSquare,
  MessagesSquare,
  Rss,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ArticleCard } from '@/components/ArticleCard';
import { PublicNavbar } from '@/components/PublicNavbar';
import { SignalWave } from '@/components/SignalWave';
import { Footer } from '@/components/landing/Footer';
import { useAuth } from '@/contexts/AuthContext';
import { useI18n } from '@/contexts/I18nContext';
import { fetchPublicRecommendedArticles } from '@/lib/api/articles';
import type { Article } from '@/types/article';

const FEATURES = [
  { id: 'summary', icon: Sparkles },
  { id: 'feeds', icon: Rss },
  { id: 'qa', icon: MessagesSquare },
  { id: 'learning', icon: BookOpenCheck },
  { id: 'insights', icon: CalendarRange },
  { id: 'discord', icon: MessageSquare },
] as const;

export default function LandingPage() {
  const { t } = useI18n();
  const { isAuthenticated } = useAuth();
  const [articles, setArticles] = useState<Article[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const loadArticles = useCallback(async () => {
    setStatus('loading');
    try {
      setArticles(await fetchPublicRecommendedArticles(3));
      setStatus('ready');
    } catch (err) {
      console.error('Error fetching landing articles:', err);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  const cta = (
    <Button size="lg" asChild className="h-12 rounded-full px-5 sm:px-7">
      <Link href={isAuthenticated ? '/today' : '/login'}>
        {isAuthenticated ? t('nav.open-app') : t('pages.landing.hero.cta-primary')}
        <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
      </Link>
    </Button>
  );

  const content = (
    <main id="main-content" tabIndex={-1} className="scroll-mt-18">
      <section className="mx-auto max-w-[79rem] px-4 py-8 lg:px-6 lg:py-14">
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-6">
          <div className="surface overflow-hidden rounded-3xl border bg-card">
            <SignalWave className="h-24 w-full border-b bg-background/40 sm:h-36 lg:h-48" />
            <div className="space-y-5 p-5 sm:p-8 lg:space-y-7">
              <h1 className="text-[clamp(1.65rem,7.6vw,3.25rem)] font-extrabold leading-tight tracking-tight lg:text-[clamp(2.4rem,3.6vw,3.25rem)]">
                {t('pages.landing.hero.title')}
                <span className="block w-fit bg-signal-gradient bg-clip-text pb-1 text-transparent">
                  {t('pages.landing.hero.title-highlight')}
                </span>
              </h1>
              <p className="max-w-[46ch] text-balance leading-relaxed text-muted-foreground sm:text-lg">
                {t('pages.landing.hero.description')}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {cta}
                <Button
                  variant="ghost"
                  className="h-12 rounded-full px-2 text-signal"
                  onClick={() =>
                    document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' })
                  }
                >
                  {t('pages.landing.hero.cta-secondary')}
                </Button>
              </div>
            </div>
          </div>

          <div className="min-w-0 space-y-4">
            <h2 className="text-lg font-bold">{t('pages.landing.feed.title')}</h2>

            {status === 'loading' && (
              <div className="space-y-4" role="status">
                <span className="sr-only">
                  <Loader2 className="h-4 w-4" />
                  {t('buttons.loading')}
                </span>
                {[1, 2, 3].map((i) => (
                  <Card key={i} className="space-y-3 p-4">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </Card>
                ))}
              </div>
            )}

            {status === 'error' && (
              <div role="alert" className="rounded-lg border border-dashed py-10 text-center">
                <p className="mb-3 text-muted-foreground">{t('pages.landing.feed.error')}</p>
                <Button variant="outline" onClick={loadArticles} className="h-11">
                  {t('pages.landing.feed.retry')}
                </Button>
              </div>
            )}

            {status === 'ready' && articles.length === 0 && (
              <p className="rounded-lg border border-dashed py-10 text-center text-muted-foreground">
                {t('pages.landing.feed.empty')}
              </p>
            )}

            {status === 'ready' &&
              articles.map((article) => (
                <ArticleCard key={article.id} article={article} layout="pick" hideActions />
              ))}
          </div>
        </div>
      </section>

      <section id="features" className="scroll-mt-16 border-y bg-card/30 py-12">
        <div className="mx-auto max-w-[79rem] px-4 lg:px-6">
          <h2 className="mb-6 text-2xl font-extrabold sm:text-3xl">
            {t('pages.landing.section.title')}
          </h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ id, icon: Icon }) => (
              <Card key={id} className="p-6">
                <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-signal/15 text-signal">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mb-2 text-lg font-semibold">
                  {t(`pages.landing.section.${id}-title`)}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(`pages.landing.section.${id}-desc`)}
                </p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="py-14">
        <div className="container mx-auto max-w-2xl px-4 text-center">
          <h2 className="mb-3 text-3xl font-bold">{t('pages.landing.cta.title')}</h2>
          <p className="mb-6 text-lg text-muted-foreground">{t('pages.landing.cta.description')}</p>
          {cta}
        </div>
      </section>
    </main>
  );

  return (
    <div className="min-h-screen">
      <PublicNavbar />
      {content}
      <Footer />
    </div>
  );
}
