'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { batchUnsubscribe } from '@/lib/api/feeds';
import { articleKeys } from '@/lib/hooks/useArticles';
import { feedKeys, useFeeds } from '@/lib/hooks/useFeeds';
import { cn } from '@/lib/utils';
import { feedsOutside, TOPIC_KEYS, topicOf, type Topic } from '@/lib/utils/topics';

const DISMISSED_KEY = 'topic-picker-dismissed';

/**
 * New accounts are subscribed to every source. Until the user has changed that,
 * offer to keep only the topics they care about.
 */
export function TopicPicker() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data: feeds = [] } = useFeeds();
  const [dismissed, setDismissed] = useState(true);
  const [chosen, setChosen] = useState<Topic[]>([]);
  const [kept, setKept] = useState<number | null>(null);

  useEffect(() => setDismissed(localStorage.getItem(DISMISSED_KEY) === '1'), []);

  const narrow = useMutation({
    mutationFn: async () => {
      const drop = feedsOutside(feeds, chosen);
      if (drop.length > 0) await batchUnsubscribe(drop.map((feed) => feed.id));
      return feeds.length - drop.length;
    },
    onSuccess: async (count) => {
      setKept(count);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: feedKeys.all }),
        queryClient.invalidateQueries({ queryKey: articleKeys.all }),
      ]);
    },
  });

  if (kept !== null) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('today.topics-saved', { count: kept })}{' '}
        <Link href="/app/subscriptions" className="font-semibold text-primary hover:underline">
          {t('today.topics-adjust')}
        </Link>
      </p>
    );
  }

  const untouched = feeds.length > 0 && feeds.every((feed) => feed.is_subscribed);
  const topics = TOPIC_KEYS.filter((topic) => feeds.some((f) => topicOf(f.category) === topic));
  if (dismissed || !untouched || topics.length < 2) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, '1');
    setDismissed(true);
  };

  return (
    <section
      aria-labelledby="topics-title"
      className="surface space-y-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div>
        <h2 id="topics-title" className="text-base font-bold">
          {t('today.topics-title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('today.topics-desc', { count: feeds.length })}
        </p>
      </div>
      <div role="group" aria-labelledby="topics-title" className="flex flex-wrap gap-2">
        {topics.map((topic) => {
          const pressed = chosen.includes(topic);
          return (
            <button
              key={topic}
              type="button"
              aria-pressed={pressed}
              onClick={() =>
                setChosen(pressed ? chosen.filter((c) => c !== topic) : [...chosen, topic])
              }
              className={cn(
                'min-h-11 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                pressed
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border hover:border-signal/60'
              )}
            >
              {t(`today.topic-${topic}`)}
            </button>
          );
        })}
      </div>
      {narrow.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('today.topics-failed')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-11"
          disabled={chosen.length === 0 || narrow.isPending}
          onClick={() => narrow.mutate()}
        >
          {narrow.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {t('today.topics-save')}
        </Button>
        <Button variant="ghost" className="h-11" disabled={narrow.isPending} onClick={dismiss}>
          {t('today.topics-all')}
        </Button>
      </div>
    </section>
  );
}
