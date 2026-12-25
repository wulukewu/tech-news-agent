'use client';

import { useState } from 'react';
import { format, formatDistanceToNow, isAfter, subDays } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { useTheme } from 'next-themes';
import {
  Archive,
  ArchiveRestore,
  Check,
  ExternalLink,
  Lightbulb,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TechDepth } from '@/components/TechDepth';
import { RatingSelector } from './RatingSelector';
import { useI18n } from '@/contexts/I18nContext';
import { cn, getCategoryBadgeStyles } from '@/lib/utils';
import type { ReadingListItem as ReadingListEntry, ReadingListStatus } from '@/types/readingList';

interface ReadingListItemProps {
  item: ReadingListEntry;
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

export function ReadingListItem({
  item,
  showStatus = true,
  onStatusChange,
  onRatingChange,
  onRemove,
}: ReadingListItemProps) {
  const { t, locale } = useI18n();
  const { theme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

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

  const statusButton = (
    status: ReadingListStatus,
    Icon: typeof Check,
    label: string,
    variant: 'default' | 'outline' = 'outline'
  ) => (
    <Button
      variant={variant}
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
    <article className="rounded-lg border border-border bg-card p-4 md:p-5">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span
          style={getCategoryBadgeStyles(item.category, (theme as 'light' | 'dark') || 'light')}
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

      <h2 className="mb-2 text-lg font-semibold leading-snug">
        <a
          href={/^https?:/.test(item.url) ? item.url : '#'}
          target="_blank"
          rel="noopener noreferrer"
          className="break-words rounded hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {item.title}
          <ExternalLink className="ml-1.5 inline h-4 w-4" aria-hidden="true" />
        </a>
      </h2>

      {item.actionableTakeaway && (
        <div className="mb-2 flex gap-2 border-l-2 border-amber-500 pl-3 text-sm">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          <p>
            <span className="sr-only">{t('article-card.takeaway-prefix')}</span>
            {item.actionableTakeaway}
          </p>
        </div>
      )}

      {item.aiSummary && (
        <div className="mb-3 text-sm text-muted-foreground">
          <p className={cn('break-words leading-relaxed', !isExpanded && 'line-clamp-2')}>
            {item.aiSummary}
          </p>
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            aria-expanded={isExpanded}
            className="min-h-[44px] text-xs font-semibold text-primary hover:underline"
          >
            {isExpanded ? t('buttons.collapse') : t('buttons.expand')}
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {t('reading-list-item.your-rating')}
          </span>
          <RatingSelector
            rating={item.rating}
            onChange={(rating) => run(() => onRatingChange(item.articleId, rating))}
            disabled={busy}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {item.status === 'Unread' &&
            statusButton('Read', Check, t('buttons.mark-as-read'), 'default')}
          {item.status === 'Read' &&
            statusButton('Unread', RotateCcw, t('reading-list-item.mark-as-unread-label'))}
          {item.status === 'Archived'
            ? statusButton('Unread', ArchiveRestore, t('reading-list-item.unarchive-label'))
            : statusButton('Archived', Archive, t('reading-list-item.archive-label'))}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => run(() => onRemove(item))}
            className="min-h-[44px] gap-1.5 text-destructive hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t('buttons.remove')}
          </Button>
        </div>
      </div>
    </article>
  );
}
