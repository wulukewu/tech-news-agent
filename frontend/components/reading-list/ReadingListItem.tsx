'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { format, formatDistanceToNow, isAfter, subDays } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import {
  Archive,
  ArchiveRestore,
  Check,
  ExternalLink,
  Lightbulb,
  MessageSquare,
  MoreHorizontal,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TechDepth } from '@/components/TechDepth';
import { ArticleGuide, useArticleGuide } from '@/components/article-card/ArticleGuide';
import { RatingSelector } from './RatingSelector';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';
import { articleChatHref } from '@/lib/utils/article-chat';
import { categoryTone } from '@/lib/utils/category-tone';
import type { ReadingListItem as ReadingListEntry, ReadingListStatus } from '@/types/readingList';

interface ReadingListItemProps {
  item: ReadingListEntry;
  resume?: { question: string; conversationId: string };
  /** Show the status label; pointless when the list is already filtered by status */
  showStatus?: boolean;
  onStatusChange: (articleId: string, status: ReadingListStatus) => Promise<void>;
  onRatingChange: (articleId: string, rating: number | null) => Promise<void>;
  onRemove: (item: ReadingListEntry) => Promise<void>;
}

const STATUS_KEYS = {
  Unread: 'reading-list-page.filter-unread',
  Read: 'reading-list-page.filter-read',
  Archived: 'reading-list-page.filter-archived',
} as const;

function ReadingPreview({
  item,
  resume,
  open,
  summaryOnly,
}: Pick<ReadingListItemProps, 'item' | 'resume'> & { open: boolean; summaryOnly: boolean }) {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(false);
  const showSummary = open ? summaryOnly : !resume;
  const canExpand = !open && (item.aiSummary?.length ?? 0) > 120;
  return (
    <>
      {resume && (
        <Link
          href={`/chat/${encodeURIComponent(resume.conversationId)}`}
          className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-primary/10 px-3 py-2 text-sm hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="min-w-0 flex-[1_1_14rem]">
            <span className="text-xs text-muted-foreground">
              {t('reading-list-item.last-question')}
            </span>
            <p className="line-clamp-2 break-words font-medium">{resume.question}</p>
          </div>
          <span className="inline-flex items-center gap-1 font-semibold text-primary">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {t('reading-list-item.continue-chat')}
          </span>
        </Link>
      )}
      {!resume && !open && item.actionableTakeaway && (
        <div className="mt-2 flex max-w-[80ch] gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>
            <span className="sr-only">{t('article-card.takeaway-prefix')}</span>
            {item.actionableTakeaway}
          </p>
        </div>
      )}
      {showSummary && item.aiSummary && (
        <div className="mt-2 max-w-[80ch] text-sm text-muted-foreground">
          <p
            className={cn(
              'break-words leading-relaxed',
              canExpand && !isExpanded && 'line-clamp-2'
            )}
          >
            {item.aiSummary}
          </p>
          {canExpand && (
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
    </>
  );
}

export function ReadingListItem({
  item,
  resume,
  showStatus = true,
  onStatusChange,
  onRatingChange,
  onRemove,
}: ReadingListItemProps) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const article = { id: item.articleId, title: item.title };
  const guide = useArticleGuide(article);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const added = new Date(item.addedAt);
  const dateLocale = locale === 'zh-TW' ? zhTW : enUS;
  const dateText = isNaN(added.getTime())
    ? t('reading-list-item.recently-added')
    : isAfter(added, subDays(new Date(), 7))
      ? formatDistanceToNow(added, { addSuffix: true, locale: dateLocale })
      : format(added, locale === 'zh-TW' ? 'yyyy年M月d日' : 'MMM d, yyyy', { locale: dateLocale });

  const statusButton = (status: ReadingListStatus, Icon: typeof Check, label: string) => (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => run(() => onStatusChange(item.articleId, status))}
      className="min-h-[44px] gap-1.5"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );

  return (
    <article
      className={cn(
        'grid grid-cols-1 gap-x-10 gap-y-3 p-4 transition-colors hover:bg-signal/5 focus-within:bg-signal/5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto]',
        resume && 'surface shadow-[inset_3px_0_hsl(var(--primary))]'
      )}
    >
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span
            style={categoryTone(item.category)}
            className="inline-flex max-w-full rounded-full px-2.5 py-0.5 font-medium"
          >
            <span className="truncate">{item.category}</span>
          </span>
          {item.source === 'discord' && <span>Discord</span>}
          <span>{t('reading-list-item.added-date', { date: dateText })}</span>
          {showStatus && (
            <span className="font-medium text-foreground">{t(STATUS_KEYS[item.status])}</span>
          )}
          {!!item.tinkeringIndex && <TechDepth index={item.tinkeringIndex} />}
        </div>

        <h2 className="text-lg font-bold leading-snug sm:text-xl">
          <button
            type="button"
            onClick={guide.toggle}
            aria-expanded={guide.open}
            aria-controls={guide.open ? guide.id : undefined}
            className="max-w-full break-words rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {item.title}
          </button>
        </h2>

        <ReadingPreview
          item={item}
          resume={resume}
          open={guide.open}
          summaryOnly={guide.guide?.basis === 'summary'}
        />
        <div className="mt-3 flex flex-wrap items-start gap-x-3 gap-y-1">
          <ArticleGuide
            article={article}
            state={guide}
            showVerdict
            prominent={!!resume}
            className="min-w-0 data-[guide-open]:basis-full"
            onAsk={() => router.push(articleChatHref(article))}
          />
          {/^https?:\/\//i.test(item.url) && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded px-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {t('article-card.open-original')}
            </a>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:flex-col lg:items-end lg:justify-start">
        <RatingSelector
          rating={item.rating}
          onChange={(rating) => run(() => onRatingChange(item.articleId, rating))}
          disabled={busy}
        />

        <div className="flex items-center gap-1">
          {item.status === 'Unread' && statusButton('Read', Check, t('buttons.mark-as-read'))}
          {item.status === 'Read' &&
            statusButton('Unread', RotateCcw, t('reading-list-item.mark-as-unread-label'))}
          {item.status === 'Archived' &&
            statusButton('Unread', ArchiveRestore, t('reading-list-item.unarchive-label'))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                className="h-11 w-11 text-muted-foreground"
                aria-label={t('reading-list-item.more-actions', { title: item.title })}
              >
                <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {item.status !== 'Archived' && (
                <DropdownMenuItem
                  className="min-h-11"
                  onSelect={() => run(() => onStatusChange(item.articleId, 'Archived'))}
                >
                  <Archive className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('reading-list-item.archive-label')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                className="min-h-11 text-destructive focus:text-destructive"
                onSelect={() => run(() => onRemove(item))}
              >
                <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                {t('buttons.remove')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </article>
  );
}
