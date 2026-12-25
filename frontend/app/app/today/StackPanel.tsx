'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX, ExternalLink, PackageCheck, Pencil, ShieldAlert } from 'lucide-react';
import { ROW_LIST } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/contexts/I18nContext';
import { fetchStack, saveStack } from '@/lib/api/stack';
import { articleKeys } from '@/lib/hooks/useArticles';
import { cn } from '@/lib/utils';
import type { StackAlert, StackItem } from '@/types/stack';
import { StackEditor } from './StackEditor';

export const stackKey = ['stack', 'items'] as const;
const SHOWN = 5;

const LOOK = {
  exploited: { icon: ShieldAlert, tone: 'text-destructive' },
  eol: { icon: CalendarX, tone: 'text-destructive' },
  eol_soon: { icon: CalendarX, tone: 'text-warning' },
  release: { icon: PackageCheck, tone: 'text-primary' },
} as const;

/** What changed in the technologies the user runs. Asks for them first when there are none. */
export function StackPanel({ onSkip }: { onSkip?: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const {
    data: items,
    isLoading,
    isError,
  } = useQuery({
    queryKey: stackKey,
    queryFn: fetchStack,
    staleTime: 30 * 60 * 1000,
  });
  const save = useMutation({
    mutationFn: saveStack,
    onSuccess: (saved) => {
      queryClient.setQueryData(stackKey, saved);
      void queryClient.invalidateQueries({ queryKey: articleKeys.today() });
      setEditing(false);
    },
  });

  if (isLoading) return <Skeleton className="h-28 rounded-xl" />;
  // The articles below are still useful without this.
  if (isError || !items) return null;

  const empty = items.length === 0;
  if (empty && !onSkip && !editing) {
    return (
      <Button variant="outline" className="h-11" onClick={() => setEditing(true)}>
        {t('stack.start')}
      </Button>
    );
  }
  if (empty || editing) {
    return (
      <section
        aria-labelledby="stack-title"
        className="surface space-y-4 rounded-xl border bg-card p-4 sm:p-5"
      >
        <div>
          <h2 id="stack-title" className="text-base font-bold">
            {t('stack.setup-title')}
          </h2>
          <p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">{t('stack.setup-desc')}</p>
        </div>
        <StackEditor
          initial={items.map((item) => item.name)}
          saving={save.isPending}
          failed={save.isError}
          onSave={(names) => save.mutate(names)}
          onCancel={() => (editing ? setEditing(false) : onSkip?.())}
          cancelLabel={editing ? t('buttons.cancel') : t('stack.skip')}
        />
      </section>
    );
  }

  const alerts = items.flatMap((item) => item.alerts.map((alert) => ({ item, alert })));
  const shown = showAll ? alerts : alerts.slice(0, SHOWN);
  const quiet = items.filter((item) => item.known && item.alerts.length === 0);
  const unknown = items.filter((item) => !item.known);

  return (
    <section aria-labelledby="stack-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="stack-title" className="text-base font-bold">
          {t('stack.title')}
        </h2>
        <Button
          variant="ghost"
          className="h-11 text-muted-foreground"
          onClick={() => setEditing(true)}
        >
          <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('stack.edit')}
        </Button>
      </div>
      <ul className={ROW_LIST}>
        {shown.map(({ item, alert }) => (
          <AlertRow key={`${item.name}-${alert.kind}-${alert.label}`} item={item} alert={alert} />
        ))}
        {alerts.length === 0 && <li className="px-4 py-4 text-sm sm:px-5">{t('stack.nothing')}</li>}
        <li className="space-y-1 px-4 py-3 text-xs text-muted-foreground sm:px-5">
          {alerts.length > 0 && quiet.length > 0 && (
            <p>{t('stack.quiet', { names: quiet.map(withLatest).join('、') })}</p>
          )}
          {alerts.length === 0 && quiet.length > 0 && (
            <p>{t('stack.latest', { names: quiet.map(withLatest).join('、') })}</p>
          )}
          {unknown.length > 0 && (
            <p>{t('stack.unknown', { names: unknown.map((item) => item.name).join('、') })}</p>
          )}
          <p>{t('stack.sources')}</p>
        </li>
      </ul>
      {alerts.length > SHOWN && (
        <Button variant="ghost" className="mt-1 h-11" onClick={() => setShowAll(!showAll)}>
          {showAll ? t('buttons.collapse') : t('stack.more', { count: alerts.length - SHOWN })}
        </Button>
      )}
    </section>
  );
}

const withLatest = (item: StackItem) => (item.latest ? `${item.name} (${item.latest})` : item.name);

function AlertRow({ item, alert }: { item: StackItem; alert: StackAlert }) {
  const { t } = useI18n();
  const { icon: Icon, tone } = LOOK[alert.kind];
  const text = (
    <>
      <span className="font-semibold">{item.name}</span>
      <span className="ml-2">
        {t(`stack.alert-${alert.kind}`, { label: alert.label, date: alert.date })}
      </span>
    </>
  );
  const row = 'flex min-h-12 items-center gap-3 px-4 py-3 text-sm sm:px-5';
  return (
    <li>
      {alert.url ? (
        <a
          href={alert.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            row,
            'hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
          )}
        >
          <Icon className={cn('h-4 w-4 shrink-0', tone)} aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words leading-relaxed">{text}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </a>
      ) : (
        <div className={row}>
          <Icon className={cn('h-4 w-4 shrink-0', tone)} aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words leading-relaxed">{text}</span>
        </div>
      )}
    </li>
  );
}
