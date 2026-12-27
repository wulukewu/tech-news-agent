'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { useUser } from '@/contexts/UserContext';
import { isDiscoveryConflict, remember } from '@/lib/api/discovery';
import { useRefreshDiscovery } from '@/lib/hooks/useDiscovery';
import { cn } from '@/lib/utils';
import { TOPIC_KEYS, type Topic } from '@/lib/utils/topics';

export function TopicPicker({
  selected = [],
  inline = false,
}: {
  selected?: Topic[];
  inline?: boolean;
}) {
  const { t } = useI18n();
  const { user } = useUser();
  const dismissedKey = `topic-picker-dismissed:${user?.id}`;
  const refresh = useRefreshDiscovery();
  const [dismissed, setDismissed] = useState(true);
  const [chosen, setChosen] = useState<Topic[]>([]);

  useEffect(() => setDismissed(localStorage.getItem(dismissedKey) === '1'), [dismissedKey]);

  const save = useMutation({
    mutationFn: () => remember(chosen.map((term) => ({ kind: 'topic', term }))),
    onSuccess: async () => {
      setChosen([]);
      await refresh();
    },
  });

  const topics = TOPIC_KEYS.filter((topic) => !selected.includes(topic));
  if ((!inline && dismissed) || !topics.length) return null;
  const titleId = inline ? 'memory-topics' : 'topics-title';

  const dismiss = () => {
    localStorage.setItem(dismissedKey, '1');
    setDismissed(true);
  };

  return (
    <section
      aria-labelledby={titleId}
      className={inline ? 'space-y-3' : 'surface space-y-4 rounded-xl border bg-card p-4 sm:p-5'}
    >
      <div>
        <h2 id={titleId} className="text-base font-bold">
          {t('today.topics-title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('today.topics-desc')}</p>
      </div>
      <div role="group" aria-labelledby={titleId} className="flex flex-wrap gap-2">
        {topics.map((topic) => {
          const pressed = chosen.includes(topic);
          return (
            <button
              key={topic}
              type="button"
              disabled={save.isPending}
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
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t(isDiscoveryConflict(save.error) ? 'discovery.full' : 'today.topics-failed')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="h-11"
          disabled={chosen.length === 0 || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {t('today.topics-save')}
        </Button>
        {!inline && (
          <Button variant="ghost" className="h-11" disabled={save.isPending} onClick={dismiss}>
            {t('today.topics-all')}
          </Button>
        )}
      </div>
    </section>
  );
}
