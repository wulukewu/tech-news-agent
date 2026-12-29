'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import {
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle,
  ChevronDown,
  ExternalLink,
  Lightbulb,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TechDepth } from '@/components/TechDepth';
import { ArticleGuide, useArticleGuide } from '@/components/article-card/ArticleGuide';
import { useSwipeActions } from '@/components/article-card/useSwipeActions';
import { useI18n } from '@/contexts/I18nContext';
import { useAddToReadingList, useUpdateReadingListStatus } from '@/lib/hooks/useReadingList';
import { SignalWave } from '@/components/SignalWave';
import { cn } from '@/lib/utils';
import { categoryTone } from '@/lib/utils/category-tone';
import type { Article } from '@/types/article';

interface ArticleCardProps {
  article: Article;
  /** Show the AI reading guide */
  showAnalysisButton?: boolean;
  /** Show reading list button */
  showReadingListButton?: boolean;
  /** Ask a question about the article */
  onAnalyze?: (articleId: string) => void;
  /** Callback when article is added to reading list */
  onAddToReadingList?: (articleId: string) => void;
  /** mobile (grid card), desktop (list row), compact (dense), lead (top story), or banner (full-width top story) */
  layout?: 'mobile' | 'desktop' | 'compact' | 'lead' | 'banner' | 'pick';
  /** 快掃清單中的序號，跨頁接續。 */
  position?: number;
  /** Hide all action buttons (useful on landing page) */
  hideActions?: boolean;
  /** Why this article is shown, e.g. a recommendation reason */
  note?: string;
  feedback?: React.ReactNode;
  /** Show a "not interested" button */
  onDismiss?: () => void;
}

const SUMMARY_TOGGLE_LENGTH = 120;

export function ArticleCard({
  article,
  showAnalysisButton = false,
  showReadingListButton = true,
  onAnalyze,
  onAddToReadingList,
  layout = 'mobile',
  position,
  hideActions = false,
  note,
  feedback,
  onDismiss,
}: ArticleCardProps) {
  const { t, locale } = useI18n();
  const addToReadingList = useAddToReadingList();
  const updateStatus = useUpdateReadingListStatus();
  const [isExpanded, setIsExpanded] = useState(false);
  // Reading an article puts it on the list too, but the user did not save it.
  const wasRead = article.readStatus?.toLowerCase() === 'read';
  const wasSaved = article.isInReadingList && !wasRead;
  const [isAdded, setIsAdded] = useState(wasSaved);
  const [isRead, setIsRead] = useState(wasRead);
  const [actionFailed, setActionFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => setIsAdded(wasSaved), [wasSaved]);
  useEffect(() => setIsRead(wasRead), [wasRead]);

  const save = async () => {
    if (isAdded) return;
    if (onAddToReadingList) {
      onAddToReadingList(article.id);
      return;
    }
    setActionFailed(false);
    try {
      await addToReadingList.mutateAsync(article.id);
      setIsAdded(true);
    } catch (error) {
      console.error('Failed to add to reading list:', error);
      setActionFailed(true);
    }
  };

  const markAsRead = async () => {
    if (isRead) return;
    setActionFailed(false);
    try {
      // Read state lives on the reading list, so the article has to be on it first.
      if (!isAdded && !article.isInReadingList) await addToReadingList.mutateAsync(article.id);
      await updateStatus.mutateAsync({ articleId: article.id, status: 'Read' });
      setIsRead(true);
    } catch (error) {
      console.error('Failed to mark as read:', error);
      setActionFailed(true);
    }
  };

  const share = async () => {
    if (navigator.share) {
      await navigator.share({ title: article.title, url: article.url }).catch(() => undefined);
      return;
    }
    await navigator.clipboard.writeText(article.url);
    setCopied(true);
  };

  const { offset, swiping, handlers } = useSwipeActions({
    enabled: !hideActions,
    onSwipeRight: save,
    onSwipeLeft: markAsRead,
  });

  const published = article.publishedAt ? new Date(article.publishedAt) : null;
  const minutesAgo = published ? Math.floor((Date.now() - published.getTime()) / 60000) : NaN;
  const dateText = !(minutesAgo >= 0)
    ? t('article-card.recently-added')
    : minutesAgo < 60
      ? t('article-card.minutes-ago', { count: minutesAgo })
      : formatDistanceToNow(published as Date, {
          addSuffix: true,
          locale: locale === 'zh-TW' ? zhTW : enUS,
        });

  const isCompact = layout === 'compact';
  const guide = useArticleGuide(article);
  const hasGuide = showAnalysisButton;
  const isList = layout === 'desktop';
  const isLead = layout === 'lead' || layout === 'banner';
  // Grid cards repeat many times, so their actions are icons on one line with the depth.
  const isGrid = layout === 'mobile' || layout === 'pick';
  const iconOnly = isCompact || isGrid;
  const verdict = guide.guide?.basis !== 'summary' && guide.guide?.verdict;
  const revealSummary = guide.open && guide.guide?.basis === 'summary';
  // Before the AI has read the article, one line is enough: it only had a teaser.
  const summary = article.actionableTakeaway && !revealSummary ? null : article.aiSummary;
  const canExpand = !!summary && summary.length > SUMMARY_TOGGLE_LENGTH;

  const meta = (
    <div
      className={cn(
        'flex min-w-0 items-center gap-x-2 gap-y-1 text-xs text-muted-foreground',
        !isCompact && 'flex-wrap'
      )}
    >
      <Badge variant="secondary" style={categoryTone(article.category)} className="max-w-full">
        <span className="truncate">{article.category}</span>
      </Badge>
      {article.feedName && <span className="max-w-[14rem] truncate">{article.feedName}</span>}
      <time
        className={isCompact ? 'hidden shrink-0 sm:inline' : undefined}
        dateTime={article.publishedAt || undefined}
      >
        {dateText}
      </time>
      {isRead && (
        <span className="inline-flex items-center gap-1 text-success">
          <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {t('buttons.read')}
        </span>
      )}
    </div>
  );

  const titleClass = cn(
    'min-w-0 break-words font-bold leading-snug',
    isLead
      ? 'block text-2xl font-extrabold leading-tight sm:text-3xl'
      : isCompact
        ? cn('text-[15px] sm:text-base', !guide.open && 'line-clamp-2')
        : isList
          ? 'line-clamp-3 text-lg'
          : 'line-clamp-3 text-base sm:text-lg'
  );
  const titleActionClass =
    'rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  // Readers click the title first. Where there is a guide, that opens it instead of
  // sending them to an English page that may ask for a subscription.
  const title = hasGuide ? (
    <h3 className="min-w-0">
      <button
        type="button"
        onClick={guide.toggle}
        aria-expanded={guide.open}
        aria-controls={guide.open ? guide.id : undefined}
        className={cn(
          titleActionClass,
          'max-w-full',
          isCompact && 'flex min-h-11 w-full items-center justify-between gap-2'
        )}
      >
        <span className={titleClass}>{article.title}</span>
        {isCompact && (
          <span
            className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary"
            aria-hidden="true"
          >
            <span className="hidden md:inline">{t('reading-guide.title')}</span>
            <ChevronDown className={cn('h-4 w-4', guide.open && 'rotate-180')} />
          </span>
        )}
      </button>
    </h3>
  ) : (
    <a href={article.url} target="_blank" rel="noopener noreferrer" className={titleActionClass}>
      <h3 className={titleClass}>{article.title}</h3>
    </a>
  );

  const actions = !hideActions && (
    <div
      className={cn(
        'flex flex-wrap items-center gap-1',
        iconOnly && 'shrink-0 justify-end',
        isCompact && '-mr-2 flex-col sm:mr-0 sm:flex-row',
        isGrid && '-mr-2 gap-0'
      )}
    >
      {hasGuide && (
        <Button
          asChild
          variant="ghost"
          size={iconOnly ? 'icon' : 'sm'}
          className={cn(
            'min-h-[44px] min-w-[44px] gap-1.5 px-2',
            isCompact && 'hidden sm:inline-flex'
          )}
        >
          <a
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
            title={iconOnly ? t('article-card.open-original') : undefined}
            aria-label={`${t('article-card.open-original')}: ${article.title}`}
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {!iconOnly && <span>{t('article-card.open-original')}</span>}
          </a>
        </Button>
      )}
      {showReadingListButton && (
        <Button
          variant={iconOnly ? 'ghost' : 'outline'}
          size={iconOnly ? 'icon' : 'sm'}
          onClick={save}
          disabled={addToReadingList.isPending || isAdded}
          title={iconOnly ? (isAdded ? t('buttons.saved') : t('buttons.read-later')) : undefined}
          aria-label={
            isAdded
              ? t('article-card.added-to-reading-list-aria')
              : t('article-card.add-to-reading-list-aria')
          }
          className="min-h-[44px] min-w-[44px] gap-1.5 px-2"
        >
          {addToReadingList.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : isAdded ? (
            <BookmarkCheck className="h-4 w-4 text-success" />
          ) : (
            <BookmarkPlus className="h-4 w-4" />
          )}
          {!iconOnly && <span>{isAdded ? t('buttons.saved') : t('buttons.read-later')}</span>}
        </Button>
      )}
      <Button
        variant="ghost"
        size={iconOnly ? 'icon' : 'sm'}
        onClick={markAsRead}
        disabled={updateStatus.isPending || isRead}
        title={iconOnly ? t('buttons.mark-as-read') : undefined}
        aria-label={t('article-card.mark-as-read-aria')}
        className={cn(
          'min-h-[44px] min-w-[44px] gap-1.5 px-2',
          isCompact && hasGuide && !guide.open && 'hidden sm:inline-flex'
        )}
      >
        {updateStatus.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <CheckCircle className={cn('h-4 w-4', isRead && 'text-success')} />
        )}
        {!iconOnly && <span>{isRead ? t('buttons.read') : t('buttons.mark-as-read')}</span>}
      </Button>
      {isList && (
        <Button
          variant="ghost"
          size="icon"
          onClick={share}
          aria-label={copied ? t('success.link-copied') : t('article-card.share-aria')}
          className="min-h-[44px] min-w-[44px]"
        >
          {copied ? <CheckCircle className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
        </Button>
      )}
    </div>
  );

  const disclosure = hasGuide && (
    <ArticleGuide
      article={article}
      state={guide}
      originalUrl={iconOnly ? article.url : undefined}
      prominent={isLead}
      hideTrigger={isCompact}
      showVerdict={isCompact}
      className={layout === 'pick' ? 'data-[guide-open]:basis-full' : undefined}
      onAsk={onAnalyze && (() => onAnalyze(article.id))}
    />
  );

  const failure = actionFailed && (
    <p role="alert" className="text-xs text-destructive">
      {t('article-card.action-failed')}
    </p>
  );

  const wrap = (children: React.ReactNode) => (
    <article className="relative h-full touch-pan-y">
      {offset !== 0 && (
        <div
          className={cn(
            'absolute inset-0 flex items-center rounded-xl px-5 text-sm font-semibold',
            offset > 0
              ? 'justify-start bg-primary text-primary-foreground'
              : 'justify-end bg-signal text-signal-foreground'
          )}
          aria-hidden="true"
        >
          {offset > 0 ? t('buttons.read-later') : t('buttons.mark-as-read')}
        </div>
      )}
      <div
        {...handlers}
        className="relative h-full"
        style={{
          transform: offset ? `translateX(${offset}px)` : undefined,
          transition: swiping ? 'none' : 'transform 0.2s ease-out',
        }}
      >
        {children}
      </div>
    </article>
  );

  if (isCompact) {
    return wrap(
      <div
        className={cn(
          'flex items-start gap-2 bg-card px-3 py-3 hover:bg-signal/5 focus-within:bg-signal/5 sm:gap-4 sm:px-5',
          guide.open && 'bg-primary/5 shadow-[inset_3px_0_hsl(var(--primary))]'
        )}
      >
        {position && (
          <span
            aria-hidden="true"
            className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-primary"
          >
            {String(position).padStart(2, '0')}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            {meta}
            {verdict && (
              <span className="hidden shrink-0 sm:inline-flex">
                <TechDepth index={article.tinkeringIndex} />
              </span>
            )}
          </div>
          {title}
          {revealSummary && summary && (
            <p className="break-words text-sm leading-relaxed">{summary}</p>
          )}
          {disclosure}
          {failure}
        </div>
        {actions}
      </div>
    );
  }
  return wrap(
    <Card
      className={cn(
        'surface-interactive relative flex flex-col overflow-hidden',
        !isLead && 'h-full',
        isList && 'sm:flex-row',
        isLead && 'surface rounded-3xl',
        layout === 'pick' && 'rounded-2xl',
        isRead && 'opacity-75'
      )}
    >
      {isLead && (
        <SignalWave
          strip
          className="h-14 w-full shrink-0 border-b bg-background/40 text-signal sm:h-20"
        />
      )}
      {article.imageUrl && !isLead && layout !== 'pick' && (
        <div
          className={cn(
            'relative aspect-video w-full shrink-0 overflow-hidden',
            isList && 'sm:aspect-auto sm:w-48'
          )}
        >
          <Image
            src={article.imageUrl}
            alt={article.title}
            width={400}
            height={225}
            className="h-full w-full object-cover"
            sizes={isList ? '(max-width: 640px) 100vw, 192px' : '(max-width: 768px) 100vw, 400px'}
            onError={(e) => {
              e.currentTarget.parentElement!.style.display = 'none';
            }}
          />
        </div>
      )}

      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-2 p-4 sm:p-5',
          isLead && 'gap-3 sm:gap-4 sm:p-7 sm:pt-6',
          layout === 'pick' && 'gap-1.5',
          layout === 'pick' && !hideActions && 'pb-2 sm:pb-2'
        )}
      >
        <div className="flex items-start justify-between gap-2">
          {meta}
          {onDismiss && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onDismiss}
              aria-label={t('recommendations.dismiss')}
              className="-mr-2 -mt-2 h-11 w-11 shrink-0"
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        {title}
        {note && <p className="text-sm text-signal">{note}</p>}

        {verdict && !revealSummary && (
          <p className={cn('leading-relaxed', isLead ? 'text-base' : 'text-sm')}>{verdict}</p>
        )}

        {!verdict && !revealSummary && article.actionableTakeaway && (
          <div className="flex gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p>
              <span className="sr-only">{t('article-card.takeaway-prefix')}</span>
              {article.actionableTakeaway}
            </p>
          </div>
        )}

        {(!verdict || revealSummary) && summary && (
          <div className="text-sm text-muted-foreground">
            <p
              className={cn(
                'leading-relaxed break-words',
                !isExpanded && !revealSummary && (isLead ? 'line-clamp-3' : 'line-clamp-2')
              )}
            >
              {summary}
            </p>
            {canExpand && !showAnalysisButton && (
              <button
                type="button"
                onClick={() => setIsExpanded(!isExpanded)}
                aria-expanded={isExpanded}
                className="min-h-[44px] text-xs font-semibold text-foreground hover:underline"
              >
                {isExpanded ? t('buttons.collapse') : t('buttons.expand')}
              </button>
            )}
          </div>
        )}

        <div
          className={cn(
            layout === 'pick'
              ? 'mt-auto flex flex-wrap items-center justify-between gap-x-2'
              : 'contents'
          )}
        >
          {disclosure}

          <div className={cn('flex flex-col gap-2', layout === 'pick' ? 'grow' : 'mt-auto pt-1')}>
            <div
              className={cn(
                isGrid ? 'flex items-center justify-between gap-2' : 'flex flex-col gap-2'
              )}
            >
              {/* 尚未讀到內文時不顯示推測的技術深度。 */}
              {verdict || !showAnalysisButton ? (
                <TechDepth index={article.tinkeringIndex} />
              ) : (
                <span className="text-xs text-muted-foreground">
                  {t(guide.guide ? 'article-card.summary-only' : 'article-card.not-read-yet')}
                </span>
              )}
              {actions}
            </div>
            {failure}
          </div>
        </div>
      </div>
      {feedback}
    </Card>
  );
}
