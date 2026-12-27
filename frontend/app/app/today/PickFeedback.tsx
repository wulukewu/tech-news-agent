'use client';

import { useMutation } from '@tanstack/react-query';
import { Check, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import { isDiscoveryConflict, reactToArticle, type Reaction } from '@/lib/api/discovery';
import { useRefreshDiscovery } from '@/lib/hooks/useDiscovery';
import { toast } from '@/lib/toast';
import type { TodayPick } from '@/types/article';

const actions = { more: ThumbsUp, less: ThumbsDown, skip: Check };

export function PickFeedback({
  article,
  current,
  learning,
}: {
  article: TodayPick;
  current?: Reaction;
  learning: boolean;
}) {
  const { t } = useI18n();
  const refresh = useRefreshDiscovery();
  const vote = useMutation({
    mutationFn: (reaction: Reaction) =>
      reactToArticle(article.id, reaction === current ? null : reaction),
    onSuccess: async (_, reaction) => {
      toast.success(
        reaction === current
          ? t('discovery.undone')
          : t('discovery.recorded', { reaction: t(`discovery.${reaction}`) })
      );
      await refresh();
    },
    onError: (error) => {
      if (isDiscoveryConflict(error)) {
        toast.error(t('discovery.paused'));
        void refresh();
      }
    },
  });
  return (
    <div>
      <div
        role="group"
        aria-label={t('discovery.rate', { name: article.title })}
        className="flex flex-wrap items-center gap-x-1 border-t border-border/70 bg-background/25 px-2 sm:px-3"
      >
        {(Object.keys(actions) as Reaction[]).map((reaction) => {
          if (!learning && reaction !== 'skip') return null;
          const Icon = actions[reaction];
          return (
            <button
              key={reaction}
              type="button"
              aria-pressed={current === reaction}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-primary"
              disabled={vote.isPending}
              onClick={() => vote.mutate(reaction)}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`discovery.${reaction}`)}
            </button>
          );
        })}
      </div>
      {vote.isError && (
        <p className="px-4 pb-2 text-sm text-destructive" role="alert">
          {t(isDiscoveryConflict(vote.error) ? 'discovery.paused' : 'discovery.error')}
        </p>
      )}
    </div>
  );
}
