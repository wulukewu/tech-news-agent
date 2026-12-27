'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { Compass, Pencil, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/contexts/I18nContext';
import {
  forget,
  isDiscoveryConflict,
  kinds,
  reactToArticle,
  remember,
  type Discovery,
  type Kind,
  type Memory,
} from '@/lib/api/discovery';
import { useRefreshDiscovery } from '@/lib/hooks/useDiscovery';
import { TopicPicker } from './TopicPicker';

type EditableMemory = Exclude<Memory, { kind: 'topic' }>;

// Pasted notes stay in this form. Only the previewed names are submitted.
function preview(text: string) {
  const names = new Map<string, string>();
  for (const part of text.normalize('NFKC').split(/[,、;\n]/)) {
    const term = part
      .trim()
      .replace(/^[-*]\s+/, '')
      .replace(/\s+/g, ' ');
    const key = term.toLowerCase();
    if (term && !names.has(key)) names.set(key, term);
  }
  return [...names.values()];
}

function invalidName(term: string) {
  return term.length > 80 || /[<>@]|:\/\//.test(term) || !/[\p{L}\p{N}]/u.test(term);
}

function ImportPreview({ terms, invalid }: { terms: string[]; invalid: boolean }) {
  const { t } = useI18n();
  if (invalid) {
    return (
      <p id="memory-error" role="alert" className="text-destructive">
        {t('discovery.invalid')}
      </p>
    );
  }
  if (terms.length < 2) return null;
  return (
    <ul aria-label={t('discovery.preview')} className="flex flex-wrap gap-1.5">
      {terms.map((term) => (
        <li
          key={term}
          className="max-w-full break-words rounded-md bg-primary/10 px-2 py-1 text-primary"
        >
          {term}
        </li>
      ))}
    </ul>
  );
}

function MemoryForm({ editing, finish }: { editing: EditableMemory | null; finish: () => void }) {
  const { t } = useI18n();
  const refresh = useRefreshDiscovery();
  const [kind, setKind] = useState<Kind>(editing?.kind ?? 'interest');
  const [text, setText] = useState(editing?.term ?? '');
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (editing) select.current?.focus();
  }, [editing]);
  const terms = editing ? [editing.term] : preview(text);
  const invalid = terms.length > 32 || terms.some(invalidName);
  const update = useMutation({
    mutationFn: () =>
      remember(
        terms.map((term) => ({ kind, term })),
        terms.length > 1 ? 'import' : 'web'
      ),
    onSuccess: async () => {
      setText('');
      if (editing) finish();
      await refresh();
    },
  });
  const watch = kind === 'watch' || kind === 'open_source';
  return (
    <>
      <form
        className="space-y-3 rounded-xl border bg-background/70 p-3"
        aria-busy={update.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (terms.length && !invalid && !update.isPending) {
            update.mutate();
          }
        }}
      >
        <label className="flex flex-wrap items-center gap-2 font-medium">
          {t('discovery.kind')}
          <select
            ref={select}
            className="h-11 min-w-0 grow rounded-md border bg-background px-2 text-base"
            value={kind}
            onChange={(event) => {
              update.reset();
              setKind(event.target.value as Kind);
            }}
            disabled={update.isPending}
          >
            {kinds.map((value) => (
              <option value={value} key={value}>
                {t(`discovery.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <Textarea
          aria-label={t('discovery.terms')}
          aria-describedby={invalid ? 'memory-hint memory-error' : 'memory-hint'}
          aria-invalid={invalid}
          required
          placeholder={t('discovery.example')}
          value={text}
          onChange={(event) => {
            update.reset();
            setText(event.target.value);
          }}
          rows={2}
          maxLength={3000}
          readOnly={!!editing || update.isPending}
          className="min-h-14 text-base"
        />
        <p id="memory-hint" className="text-muted-foreground">
          {editing ? t('discovery.changing') : t('discovery.import')}
          {watch && (
            <>
              {' '}
              {t('discovery.watch-hint')}{' '}
              <Link
                className="font-medium text-primary underline"
                href="/app/settings/notifications"
              >
                {t('discovery.notifications')}
              </Link>
            </>
          )}
        </p>
        <ImportPreview terms={terms} invalid={invalid} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            className="h-11"
            disabled={!terms.length || invalid || update.isPending}
          >
            {terms.length > 1
              ? t('discovery.import-count', { count: terms.length })
              : t('discovery.save')}
          </Button>
          {editing && (
            <Button
              type="button"
              className="h-11"
              variant="ghost"
              onClick={finish}
              disabled={update.isPending}
            >
              {t('discovery.cancel')}
            </Button>
          )}
          {update.isSuccess && (
            <span role="status" className="text-primary">
              {t('discovery.saved')}
            </span>
          )}
        </div>
      </form>
      {update.isError && (
        <p role="alert" className="text-destructive">
          {t(isDiscoveryConflict(update.error) ? 'discovery.full' : 'discovery.error')}
        </p>
      )}
    </>
  );
}

function Editor({ profile }: { profile: Discovery }) {
  const { t, locale } = useI18n();
  const refresh = useRefreshDiscovery();
  const [editing, setEditing] = useState<EditableMemory | null>(null);
  const update = useMutation({
    mutationFn: (operation: () => Promise<void>) => operation(),
    onSuccess: refresh,
  });
  const name = (item: Memory) =>
    item.kind === 'topic' ? t(`today.topic-${item.term}`) : item.term;
  return (
    <div className="min-w-0 space-y-5 text-sm">
      <MemoryForm key={editing?.id ?? 'new'} editing={editing} finish={() => setEditing(null)} />
      {update.isError && (
        <p role="alert" className="text-destructive">
          {t('discovery.error')}
        </p>
      )}
      <section>
        <h3 className="font-bold">{t('discovery.stored', { count: profile.memories.length })}</h3>
        <p className="mt-1 text-muted-foreground">{t('discovery.chat-example')}</p>
        <ul className="mt-2 divide-y">
          {profile.memories.map((item) => (
            <li key={item.id} className="flex items-center gap-1 py-1.5">
              <div className="min-w-0 grow">
                <p className="break-words font-semibold">{name(item)}</p>
                <p className="text-xs text-muted-foreground">
                  <span className="text-signal">{t(`discovery.${item.kind}`)}</span> ·{' '}
                  {t(`discovery.from-${item.origin}`)}
                  {item.expires_at &&
                    ` · ${t('discovery.until', { date: new Date(item.expires_at).toLocaleDateString(locale) })}`}
                </p>
              </div>
              {item.kind !== 'topic' && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0"
                  aria-label={t('discovery.change', { name: name(item) })}
                  disabled={update.isPending || !!editing}
                  onClick={() => {
                    update.reset();
                    setEditing(item);
                  }}
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 shrink-0"
                aria-label={t('discovery.forget', { name: name(item) })}
                disabled={update.isPending || !!editing}
                onClick={() => update.mutate(() => forget(item.id))}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-bold">
          {t('discovery.history', { count: profile.feedback.length })}
        </summary>
        <p className="text-muted-foreground">
          {t(profile.learning_enabled ? 'discovery.learning' : 'discovery.paused')}{' '}
          <Link href="/app/settings/preferences" className="font-medium text-primary underline">
            {t('discovery.learning-settings')}
          </Link>
        </p>
        <ul className="mt-2 divide-y">
          {profile.feedback.map((item) => (
            <li key={item.article_id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 grow break-words">
                <p className="text-xs text-signal">
                  {t(`discovery.${item.reaction}`)} · {item.category}
                </p>
                {item.title}
              </div>
              <Button
                variant="ghost"
                className="h-11 shrink-0 px-2"
                disabled={update.isPending}
                onClick={() => update.mutate(() => reactToArticle(item.article_id, null))}
              >
                <Undo2 className="mr-1 h-4 w-4" aria-hidden="true" />
                {t('discovery.undo')}
              </Button>
            </li>
          ))}
        </ul>
      </details>
      <TopicPicker
        inline
        selected={profile.memories.flatMap((item) => (item.kind === 'topic' ? [item.term] : []))}
      />
    </div>
  );
}

export function DiscoveryPanel({
  profile,
  failed,
  retry,
}: {
  profile?: Discovery;
  failed: boolean;
  retry: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 gap-2">
          <Compass aria-hidden="true" className="h-4 w-4 text-signal" />
          {t('discovery.title')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('discovery.title')}</DialogTitle>
          <DialogDescription>{t('discovery.description')}</DialogDescription>
        </DialogHeader>
        {failed && (
          <div role="alert">
            {t('discovery.load-error')}{' '}
            <Button variant="outline" onClick={retry}>
              {t('discovery.retry')}
            </Button>
          </div>
        )}
        {!failed && profile && <Editor profile={profile} />}
        {!failed && !profile && <p role="status">{t('discovery.loading')}</p>}
      </DialogContent>
    </Dialog>
  );
}
