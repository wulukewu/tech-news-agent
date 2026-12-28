'use client';

import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ExternalLink, Loader2, MessageSquare, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { fetchReadingGuide } from '@/lib/api/articles';
import { retryMinutes } from '@/lib/api/errors';
import { articleKeys } from '@/lib/hooks/useArticles';
import { cn } from '@/lib/utils';
import type { Article, ReadingGuide } from '@/types/article';

type GuideArticle = Pick<Article, 'id' | 'readingGuide'>;

/** Whether the guide is open, shared by the guide and whatever else opens it. */
export function useArticleGuide(article: GuideArticle) {
  const queryClient = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const read = useMutation({
    mutationFn: () => fetchReadingGuide(article.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: articleKeys.all }),
  });
  const guide = article.readingGuide ?? read.data;
  const toggle = () => {
    if (!open && !guide && !read.isPending) read.mutate();
    setOpen(!open);
  };
  return { id, open, toggle, guide, read };
}

interface ArticleGuideProps {
  article: GuideArticle;
  /** From useArticleGuide, when something else can open the guide too */
  state?: ReturnType<typeof useArticleGuide>;
  /** Ask a question about this article */
  onAsk?: () => void;
  /** Link to the article, where the card itself only has room for an icon */
  originalUrl?: string;
  prominent?: boolean;
  className?: string;
}

/**
 * What the AI made of the article, opened in place. The first reader of an
 * older article waits while the AI reads it; after that it is stored.
 */
export function ArticleGuide({
  article,
  state,
  onAsk,
  originalUrl,
  className,
  prominent,
}: ArticleGuideProps) {
  const { t } = useI18n();
  const own = useArticleGuide(article);
  const { id, open, toggle, guide, read } = state ?? own;
  const wait = read.isError ? retryMinutes(read.error) : undefined;

  return (
    <div className={className} data-guide-open={open || undefined}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={cn(
          'flex min-h-11 items-center gap-1.5 rounded-full text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
          prominent
            ? 'bg-primary px-5 text-primary-foreground hover:bg-primary/90'
            : 'border border-primary/40 bg-primary/10 px-4 text-primary hover:bg-primary/20'
        )}
      >
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        {t('reading-guide.title')}
        <ChevronDown
          className={cn('h-4 w-4 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={id} className="mt-3 space-y-4 border-t pt-3 text-sm" aria-live="polite">
          {guide ? (
            // The card already shows the verdict once the article has its guide
            <GuideBody guide={guide} showVerdict={!article.readingGuide} />
          ) : read.isError ? (
            <div role="alert" className="space-y-2">
              <p>{wait ? t('reading-guide.busy', { minutes: wait }) : t('reading-guide.failed')}</p>
              <Button variant="outline" className="h-11" onClick={() => read.mutate()}>
                {t('buttons.retry')}
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t('reading-guide.reading')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {onAsk && (
              <Button variant="outline" className="h-11 flex-1" onClick={onAsk}>
                <MessageSquare className="mr-2 h-4 w-4" aria-hidden="true" />
                {t('reading-guide.ask')}
              </Button>
            )}
            {originalUrl && (
              <Button asChild variant="outline" className="h-11 flex-1">
                <a href={originalUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('article-card.open-original')}
                </a>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function GuideBody({
  guide,
  showVerdict = true,
}: {
  guide: ReadingGuide;
  showVerdict?: boolean;
}) {
  const { t } = useI18n();
  if (guide.basis === 'summary') {
    return <p className="text-muted-foreground">{t('reading-guide.no-full-text')}</p>;
  }
  return (
    <>
      {showVerdict && <p className="font-semibold leading-relaxed">{guide.verdict}</p>}
      {guide.plain && <p className="leading-relaxed">{guide.plain}</p>}
      <ul className="list-disc space-y-1.5 pl-5 leading-relaxed marker:text-primary">
        {guide.points.map((point, index) => (
          <li key={point}>
            {point}
            {guide.quotes?.[index] && (
              <details className="group mt-0.5">
                <summary className="inline-flex min-h-8 cursor-pointer list-none items-center rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  {t('reading-guide.original')}
                  <ChevronDown
                    className="ml-0.5 h-3 w-3 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <blockquote className="border-l-2 border-signal pl-3 text-xs italic leading-relaxed text-muted-foreground">
                  {guide.quotes[index]}
                </blockquote>
              </details>
            )}
          </li>
        ))}
      </ul>
      {guide.prerequisites.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs text-muted-foreground">{t('reading-guide.prerequisites')}</h4>
          <dl className="space-y-1 leading-relaxed">
            {guide.prerequisites.map(({ term, meaning }) => (
              <div key={term}>
                <dt className="inline font-semibold">{term}</dt>
                <dd className="ml-2 inline text-muted-foreground">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {guide.section && (
        <div>
          <h4 className="mb-1 text-xs text-muted-foreground">{t('reading-guide.section')}</h4>
          <p className="leading-relaxed">
            <span className="font-semibold">{guide.section}</span>
            {guide.section_reason && (
              <span className="ml-2 text-muted-foreground">{guide.section_reason}</span>
            )}
          </p>
        </div>
      )}
      {guide.audience && (
        <div>
          <h4 className="mb-1 text-xs text-muted-foreground">{t('reading-guide.audience')}</h4>
          <p className="leading-relaxed">{guide.audience}</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {guide.basis === 'partial' ? t('reading-guide.partial') : t('reading-guide.full')}
        {guide.linked_url && (
          <>
            {' '}
            {t('reading-guide.linked')}{' '}
            <a
              href={guide.linked_url}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all underline hover:text-foreground"
            >
              {new URL(guide.linked_url).hostname}
            </a>
          </>
        )}
      </p>
    </>
  );
}
