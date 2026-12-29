'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarX,
  Check,
  ChevronDown,
  ExternalLink,
  PackageCheck,
  Pencil,
  ShieldAlert,
  Undo2,
} from 'lucide-react';
import { ROW_LIST } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { dismissAlert, saveStack } from '@/lib/api/stack';
import { articleKeys } from '@/lib/hooks/useArticles';
import { cn } from '@/lib/utils';
import type { StackAlert, StackItem } from '@/types/stack';
import { StackEditor } from './StackEditor';

export const stackKeyFor = (userId: string) => ['stack', 'items', userId] as const;
const URGENCY: StackAlert['kind'][] = ['exploited', 'eol', 'eol_soon', 'release'];

const LOOK = {
  exploited: { icon: ShieldAlert, tone: 'text-destructive' },
  eol: { icon: CalendarX, tone: 'text-destructive' },
  eol_soon: { icon: CalendarX, tone: 'text-warning' },
  release: { icon: PackageCheck, tone: 'text-primary' },
} as const;

/** 使用中的技術有哪些變動。 */
export function StackPanel({ userId, items }: { userId: string; items: StackItem[] }) {
  const stackKey = stackKeyFor(userId);
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const closeEditor = () => {
    setEditing(false);
    editButton.current?.focus();
  };
  const save = useMutation({
    mutationFn: saveStack,
    onSuccess: (saved) => {
      queryClient.setQueryData(stackKey, saved);
      void queryClient.invalidateQueries({ queryKey: articleKeys.today() });
      closeEditor();
    },
  });

  const dismiss = useMutation({
    mutationFn: ({ id, dismissed }: StackAlert) => dismissAlert(id, !dismissed),
    // At once, and undone when the server refuses
    onMutate: ({ id }) => toggleDismissed(id),
    onError: (_error, { id }) => toggleDismissed(id),
  });
  const toggleDismissed = (id: string) =>
    queryClient.setQueryData<StackItem[]>(stackKey, (old) =>
      old?.map((item) => ({
        ...item,
        alerts: item.alerts.map((alert) =>
          alert.id === id ? { ...alert, dismissed: !alert.dismissed } : alert
        ),
      }))
    );

  const empty = items.length === 0;
  const every = items
    .flatMap((item) => item.alerts.map((alert) => ({ item, alert })))
    .sort((a, b) => URGENCY.indexOf(a.alert.kind) - URGENCY.indexOf(b.alert.kind));
  const alerts = every.filter(({ alert }) => !alert.dismissed);
  const done = every.filter(({ alert }) => alert.dismissed);
  // Keep every exploited vulnerability visible, even when the list is folded.
  const limit = Math.max(1, alerts.filter(({ alert }) => alert.kind === 'exploited').length);
  const shown = [...(showAll ? alerts : alerts.slice(0, limit)), ...(showDone ? done : [])];
  const quiet = items.filter((item) => item.known && item.alerts.length === 0);
  const unknown = items.filter((item) => !item.known && item.alerts.length === 0);

  return (
    <section aria-labelledby="stack-title">
      <h2 id="stack-title" className="sr-only">
        {t('stack.title')}
      </h2>
      <ul id="stack-alerts" hidden={shown.length === 0} className={ROW_LIST}>
        {shown.map(({ item, alert }) => (
          <AlertRow
            key={alert.id}
            item={item}
            alert={alert}
            onToggle={() => dismiss.mutate(alert)}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-start gap-x-1">
        {!empty && (
          <details className="min-w-0 flex-auto space-y-1 text-xs text-muted-foreground open:basis-full open:pb-3">
            <summary className="w-fit cursor-pointer rounded py-3.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              {t('stack.details')}
            </summary>
            {alerts.length === 0 && (
              <p>{t(done.length > 0 ? 'stack.all-done' : 'stack.nothing')}</p>
            )}
            {quiet.length > 0 && (
              <p>
                {t(alerts.length > 0 ? 'stack.quiet' : 'stack.latest', {
                  names: quiet.map(withLatest).join('、'),
                })}
              </p>
            )}
            {unknown.length > 0 && (
              <p>{t('stack.unknown', { names: unknown.map((item) => item.name).join('、') })}</p>
            )}
            {shown.some(({ alert }) => alert.kind.startsWith('eol')) && (
              <p>{t('stack.distribution')}</p>
            )}
            <p>{t('stack.sources')}</p>
          </details>
        )}
        {alerts.length > limit && (
          <Button
            variant="ghost"
            className="h-11 px-2 text-primary"
            aria-expanded={showAll}
            aria-controls="stack-alerts"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? t('buttons.collapse') : t('stack.more', { count: alerts.length - limit })}
          </Button>
        )}
        {done.length > 0 && (
          <Button
            variant="ghost"
            className="h-11 text-muted-foreground"
            aria-expanded={showDone}
            aria-controls="stack-alerts"
            onClick={() => setShowDone(!showDone)}
          >
            {t(showDone ? 'stack.hide-done' : 'stack.show-done', { count: done.length })}
          </Button>
        )}
        <Button
          ref={editButton}
          variant="ghost"
          className={cn(
            'min-h-11 px-2',
            empty
              ? 'h-auto w-full justify-between whitespace-normal text-left text-primary'
              : 'text-muted-foreground'
          )}
          aria-expanded={editing}
          aria-controls="stack-editor"
          aria-disabled={save.isPending}
          onClick={() => {
            if (save.isPending) return;
            save.reset();
            setEditing(!editing);
          }}
        >
          {!empty && <Pencil aria-hidden="true" />}
          {t(empty ? 'stack.start' : 'stack.edit')}
          {empty && <ChevronDown className={cn(editing && 'rotate-180')} aria-hidden="true" />}
        </Button>
      </div>
      <div id="stack-editor" hidden={!editing}>
        {editing && (
          <div className="surface mt-2 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
            <div>
              <h3 className="text-base font-bold">{t('stack.setup-title')}</h3>
              <p className="mt-1 max-w-[65ch] text-sm text-muted-foreground">
                {t('stack.setup-desc')}
              </p>
            </div>
            <StackEditor
              initial={items.map((item) => item.name)}
              saving={save.isPending}
              failed={save.isError}
              onSave={(names) => save.mutate(names)}
              onCancel={closeEditor}
            />
          </div>
        )}
      </div>
    </section>
  );
}

const withLatest = (item: StackItem) => (item.latest ? `${item.name} (${item.latest})` : item.name);

function AlertRow({
  item,
  alert,
  onToggle,
}: {
  item: StackItem;
  alert: StackAlert;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const { icon: Icon, tone } = LOOK[alert.kind];
  const text = t(`stack.alert-${alert.kind}`, { label: alert.label, date: alert.date });
  const toggle = t(alert.dismissed ? 'stack.undo' : 'stack.dismiss');
  return (
    <li
      className={cn(
        'flex items-start gap-3 py-2 pl-4 pr-1 text-sm sm:pl-5',
        alert.dismissed && 'opacity-60'
      )}
    >
      <Icon className={cn('mt-3.5 h-4 w-4 shrink-0', tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1 break-words py-2.5 leading-relaxed">
        <span className="mr-2 font-semibold">{item.name}</span>
        {alert.url ? (
          <a
            href={alert.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {text}
            <ExternalLink className="ml-1.5 inline h-3.5 w-3.5 opacity-60" aria-hidden="true" />
          </a>
        ) : (
          text
        )}
        {alert.also.length > 0 && (
          <span className="block text-xs text-muted-foreground">
            {t('stack.also', { list: alert.also.join('、') })}
          </span>
        )}
        {alert.supported.length > 0 && (
          <span className="block text-xs text-muted-foreground">
            {t('stack.supported', { versions: alert.supported.join('、') })}
          </span>
        )}
      </div>
      <Button
        variant="ghost"
        className="h-11 shrink-0 px-3 text-muted-foreground"
        aria-label={`${toggle}: ${item.name} ${text}`}
        onClick={onToggle}
      >
        {alert.dismissed ? (
          <Undo2 className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Check className="h-4 w-4" aria-hidden="true" />
        )}
        <span className="ml-1.5 hidden sm:inline">{toggle}</span>
      </Button>
    </li>
  );
}
