'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Star, Archive, ArchiveRestore, Loader2, MoreHorizontal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ConversationSummary } from '@/lib/api/conversations';
import { updateConversation } from '@/lib/api/conversations';
import { useI18n } from '@/contexts/I18nContext';
import { toast } from '@/lib/toast';
import { DeleteConversationDialog } from './DeleteConversationDialog';
import { PlatformBadge } from './PlatformBadge';
import { relativeTime } from './relativeTime';

// ─── Props ────────────────────────────────────────────────────────────────────

interface ConversationCardProps {
  conversation: ConversationSummary;
  onUpdate?: (updated: ConversationSummary) => void;
  onDeleted?: (id: string) => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * ConversationCard is one row of the conversation history, with quick actions.
 * Validates Requirements 3.1, 3.2
 */
export function ConversationCard({ conversation, onUpdate, onDeleted }: ConversationCardProps) {
  const { t, locale } = useI18n();
  const [loadingAction, setLoadingAction] = useState<'favorite' | 'archive' | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const timeDisplay = relativeTime(conversation.last_message_at, locale);

  const handleToggleFavorite = async () => {
    if (loadingAction) return;
    setLoadingAction('favorite');
    try {
      const updated = await updateConversation(conversation.id, {
        is_favorite: !conversation.is_favorite,
      });
      onUpdate?.(updated);
    } catch (err) {
      console.error('Failed to toggle favorite:', err);
      toast.error(t('chat.update-failed'));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleToggleArchive = async () => {
    if (loadingAction) return;
    setLoadingAction('archive');
    try {
      const updated = await updateConversation(conversation.id, {
        is_archived: !conversation.is_archived,
      });
      onUpdate?.(updated);
    } catch (err) {
      console.error('Failed to toggle archive:', err);
      toast.error(t('chat.update-failed'));
    } finally {
      setLoadingAction(null);
    }
  };

  return (
    <article className="group relative flex items-center gap-1 py-2 pl-4 pr-2 transition-colors hover:bg-muted/40 sm:pl-5">
      <div className="min-w-0 flex-1 py-1">
        <h2 className="text-sm font-semibold leading-snug">
          {/* The link's ::after covers the row, so buttons stay separate controls */}
          <Link
            href={`/app/chat/${conversation.id}`}
            className="line-clamp-2 break-words after:absolute after:inset-0 group-hover:text-primary focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            {conversation.title}
          </Link>
        </h2>
        {conversation.summary && (
          <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">
            {conversation.summary}
          </p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {conversation.platform !== 'web' && <PlatformBadge platform={conversation.platform} />}
          <span>{t('chat.message-count', { count: conversation.message_count })}</span>
          {timeDisplay && <span>{timeDisplay}</span>}
          {conversation.is_archived && <span>{t('chat.filter-archived')}</span>}
          {conversation.tags?.length > 0 && (
            <span className="min-w-0 truncate">
              <span className="sr-only">{t('chat.tags-label')} </span>
              {conversation.tags.map((tag) => `#${tag}`).join(' ')}
            </span>
          )}
        </div>
      </div>

      <div className="relative z-10 flex shrink-0 items-center">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleToggleFavorite}
          disabled={loadingAction !== null}
          aria-label={
            conversation.is_favorite ? t('chat.unfavorite-aria') : t('chat.favorite-aria')
          }
          aria-pressed={conversation.is_favorite}
          className={cn(
            'h-11 w-11',
            conversation.is_favorite
              ? 'text-warning hover:text-warning'
              : 'text-muted-foreground hover:text-warning'
          )}
        >
          {loadingAction === 'favorite' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Star
              className="h-4 w-4"
              fill={conversation.is_favorite ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          )}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              disabled={loadingAction !== null}
              aria-label={t('chat.more-actions', { title: conversation.title })}
              className="h-11 w-11 text-muted-foreground"
            >
              {loadingAction === 'archive' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem className="min-h-11" onSelect={handleToggleArchive}>
              {conversation.is_archived ? (
                <ArchiveRestore className="mr-2 h-4 w-4" aria-hidden="true" />
              ) : (
                <Archive className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {conversation.is_archived ? t('chat.unarchive') : t('chat.archive')}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="min-h-11 text-destructive focus:text-destructive"
              onSelect={() => setConfirmingDelete(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('chat.delete-conversation')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <DeleteConversationDialog
        conversation={conversation}
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        onDeleted={(id) => onDeleted?.(id)}
      />
    </article>
  );
}
