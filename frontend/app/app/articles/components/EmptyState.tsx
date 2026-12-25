import Link from 'next/link';
import { AlertCircle, Inbox, Rss, SearchX } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';

export type ArticleEmptyReason =
  | { type: 'error'; onRetry: () => void }
  | { type: 'filtered'; onClear: () => void }
  | { type: 'no-subscriptions' }
  | { type: 'no-articles'; subscribed: number; lastFetched: string | null };

export function EmptyState(reason: ArticleEmptyReason) {
  const { t, locale } = useI18n();

  const content = () => {
    switch (reason.type) {
      case 'error':
        return {
          icon: AlertCircle,
          title: t('articles-page.error-title'),
          description: t('articles-page.error-desc'),
          action: <Button onClick={reason.onRetry}>{t('buttons.retry')}</Button>,
        };
      case 'filtered':
        return {
          icon: SearchX,
          title: t('articles-page.filtered-empty-title'),
          description: t('articles-page.filtered-empty-desc'),
          action: <Button onClick={reason.onClear}>{t('articles-page.clear-filters')}</Button>,
        };
      case 'no-subscriptions':
        return {
          icon: Rss,
          title: t('articles-page.no-subs-title'),
          description: t('articles-page.no-subs-desc'),
          action: (
            <Button asChild>
              <Link href="/app/subscriptions">{t('pages.articles.empty-browse-feeds')}</Link>
            </Button>
          ),
        };
      case 'no-articles':
        return {
          icon: Inbox,
          title: t('articles-page.no-new-title'),
          description: reason.lastFetched
            ? t('articles-page.no-new-desc-fetched', {
                count: reason.subscribed,
                time: formatDistanceToNow(new Date(reason.lastFetched), {
                  addSuffix: true,
                  locale: locale === 'zh-TW' ? zhTW : enUS,
                }),
              })
            : t('articles-page.no-new-desc', { count: reason.subscribed }),
          action: (
            <Button asChild variant="outline">
              <Link href="/app/subscriptions">{t('articles-page.check-feeds')}</Link>
            </Button>
          ),
        };
    }
  };

  const { icon: Icon, title, description, action } = content();

  return (
    <section
      className="flex min-h-[40vh] flex-col items-center justify-center gap-4 text-center"
      role={reason.type === 'error' ? 'alert' : undefined}
    >
      <div className="rounded-full bg-muted p-4">
        <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      </div>
      <div>
        <h2 className="mb-1 text-xl font-semibold">{title}</h2>
        <p className="max-w-md text-muted-foreground">{description}</p>
      </div>
      {action}
    </section>
  );
}
