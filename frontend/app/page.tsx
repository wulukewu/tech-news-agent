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
    <Button size="lg" asChild className="h-12">
      <Link href={isAuthenticated ? '/app' : '/login'}>
        {isAuthenticated ? t('nav.open-app') : t('pages.landing.hero.cta-primary')}
        <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
      </Link>
    </Button>
  );

  return (
    <div className="min-h-screen">
      <PublicNavbar />

      <section className="container relative mx-auto px-4 py-10 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-12 items-start">
          <div className="space-y-6 lg:pt-6">
            <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl lg:text-6xl lg:leading-[1.12]">
              {t('pages.landing.hero.title')}
              <span className="block w-fit bg-signal-gradient bg-clip-text pb-1 text-transparent">
                {t('pages.landing.hero.title-highlight')}
              </span>
            </h1>
            <p className="text-lg lg:text-xl text-muted-foreground leading-relaxed">
              {t('pages.landing.hero.description')}
            </p>
            <div className="flex flex-wrap gap-3">
              {cta}
              <Button
                variant="outline"
                size="lg"
                className="h-12"
                onClick={() =>
                  document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' })
                }
              >
                {t('pages.landing.hero.cta-secondary')}
              </Button>
            </div>
            <SignalWave className="hidden h-52 w-full lg:block" />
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
                <ArticleCard key={article.id} article={article} hideActions={true} />
              ))}
          </div>
        </div>
      </section>

      <section id="features" className="scroll-mt-16 border-y border-border/60 bg-card/30 py-16">
        <div className="container mx-auto px-4">
          <h2 className="mb-8 text-center text-3xl font-bold">
            {t('pages.landing.section.title')}
          </h2>
          <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-2 lg:grid-cols-3">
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

      <Footer />
    </div>
  );
}
