'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Star, Archive, ArchiveRestore, MessageSquare, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
 * ConversationCard displays a single conversation summary with quick actions.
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
    <article
      className={cn(
        'group relative flex h-full flex-col gap-3 break-words rounded-lg border bg-card p-4',
        'transition-all duration-200 hover:shadow-md hover:border-primary/40'
      )}
    >
      {/* Header row: title + platform badge */}
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
          {/* The link's ::after covers the card, so buttons stay separate controls */}
          <Link
            href={`/app/chat/${conversation.id}`}
            className="line-clamp-2 after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {conversation.title}
          </Link>
        </h2>
        <PlatformBadge platform={conversation.platform} />
      </div>

      {/* Summary */}
      {conversation.summary && (
        <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
          {conversation.summary}
        </p>
      )}

      {/* Tags */}
      {conversation.tags && conversation.tags.length > 0 && (
        <div className="flex flex-wrap gap-1" aria-label={t('chat.tags-label')}>
          {conversation.tags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground"
            >
              {tag}
            </span>
          ))}
          {conversation.tags.length > 4 && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-muted text-muted-foreground">
              +{conversation.tags.length - 4}
            </span>
          )}
        </div>
      )}

      {/* Footer row: message count + time + actions */}
      <div className="flex items-center justify-between gap-2 mt-auto">
        {/* Left: message count + time */}
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('chat.message-count', { count: conversation.message_count })}</span>
          </span>
          {timeDisplay && <span>{timeDisplay}</span>}
        </div>

        {/* Right: quick action buttons */}
        <div className="relative z-10 flex items-center">
          {/* Favorite toggle */}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleToggleFavorite}
            disabled={loadingAction !== null}
            aria-label={
              conversation.is_favorite ? t('chat.unfavorite-aria') : t('chat.favorite-aria')
            }
            aria-pressed={conversation.is_favorite}
            className={cn(
              'h-11 w-11 p-0 cursor-pointer',
              conversation.is_favorite
                ? 'text-warning hover:text-warning'
                : 'text-muted-foreground hover:text-warning'
            )}
          >
            {loadingAction === 'favorite' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Star
                className="h-3.5 w-3.5"
                fill={conversation.is_favorite ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
            )}
          </Button>

          {/* Archive toggle */}
          <Button
            variant="ghost"
            size="sm"
            onClick={handleToggleArchive}
            disabled={loadingAction !== null}
            aria-label={
              conversation.is_archived ? t('chat.unarchive-aria') : t('chat.archive-aria')
            }
            aria-pressed={conversation.is_archived}
            className="h-11 w-11 p-0 cursor-pointer text-muted-foreground hover:text-foreground"
          >
            {loadingAction === 'archive' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : conversation.is_archived ? (
              <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirmingDelete(true)}
            disabled={loadingAction !== null}
            aria-label={t('chat.delete-aria', { title: conversation.title })}
            className="h-11 w-11 cursor-pointer p-0 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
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
