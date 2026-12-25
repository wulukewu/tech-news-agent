'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { Bell, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/contexts/I18nContext';
import { tr } from '@/lib/i18n-utils';
import {
  batchOperation,
  dismissReminder,
  getPendingReminders,
  markReminderAsRead,
  markReminderAsUnread,
  type IntelligentReminder,
} from '@/lib/api/reminders';

const PAGE_SIZE = 10;
const VIEWS = ['unread', 'all', 'read', 'dismissed'] as const;
type View = (typeof VIEWS)[number];
type Action = 'read' | 'unread' | 'dismiss';

interface ReminderGroup {
  latest: IntelligentReminder;
  ids: string[];
  read: boolean;
}

// The same article can be reminded several times; show and update it as one.
function groupByTitle(reminders: IntelligentReminder[]): ReminderGroup[] {
  const groups = new Map<string, ReminderGroup>();
  for (const reminder of reminders) {
    const title = reminder.reminder_context.title;
    const group = groups.get(title);
    if (group) {
      group.ids.push(reminder.id);
      group.read = group.read && reminder.status === 'read';
    } else {
      groups.set(title, {
        latest: reminder,
        ids: [reminder.id],
        read: reminder.status === 'read',
      });
    }
  }
  return [...groups.values()];
}

async function applyAction(ids: string[], action: Action): Promise<void> {
  if (action === 'unread') {
    await Promise.all(ids.map(markReminderAsUnread));
  } else if (ids.length > 1) {
    await batchOperation(ids, action);
  } else if (action === 'read') {
    await markReminderAsRead(ids[0]!);
  } else {
    await dismissReminder(ids[0]!);
  }
}

export default function RemindersPage() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>('unread');
  const [visible, setVisible] = useState(PAGE_SIZE);

  const source = view === 'dismissed' ? 'dismissed' : 'all';
  const query = useQuery({
    queryKey: ['reminders', 'list', source],
    queryFn: () => getPendingReminders(source),
  });
  const update = useMutation({
    mutationFn: ({ ids, action }: { ids: string[]; action: Action }) => applyAction(ids, action),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['reminders'] }),
  });

  const groups = groupByTitle(query.data ?? []);
  const unread = groups.filter((group) => !group.read);
  const shown =
    view === 'unread' ? unread : view === 'read' ? groups.filter((group) => group.read) : groups;

  return (
    <div className="container mx-auto max-w-4xl px-4 py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t('pages.reminders.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('pages.reminders.inbox.intro')}</p>
        </div>
        <Button variant="outline" className="h-11" asChild>
          <Link href="/app/settings/reminders">
            <Settings className="h-4 w-4 mr-2" aria-hidden="true" />
            {t('pages.reminders.inbox.settings-link')}
          </Link>
        </Button>
      </div>

      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={t('pages.reminders.inbox.filter')}
      >
        {VIEWS.map((item) => (
          <Button
            key={item}
            variant={view === item ? 'default' : 'outline'}
            className="h-11"
            aria-pressed={view === item}
            onClick={() => {
              setView(item);
              setVisible(PAGE_SIZE);
            }}
          >
            {tr(t, `pages.reminders.filters.${item}`)}
            {item === 'unread' && source === 'all' && query.data ? ` (${unread.length})` : ''}
          </Button>
        ))}
        {view === 'unread' && unread.length > 0 && (
          <Button
            variant="ghost"
            className="h-11 sm:ml-auto"
            disabled={update.isPending}
            onClick={() =>
              update.mutate({ ids: unread.flatMap((group) => group.ids), action: 'read' })
            }
          >
            {t('pages.reminders.actions.read-all')}
          </Button>
        )}
      </div>

      {update.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t('pages.reminders.inbox.update-failed')}
        </p>
      )}

      {query.isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : query.isError ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-destructive">{t('pages.reminders.inbox.load-failed')}</p>
          <Button variant="outline" className="h-11" onClick={() => query.refetch()}>
            {t('pages.reminders.inbox.retry')}
          </Button>
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 px-4 text-center">
          <Bell className="mx-auto h-10 w-10 text-muted-foreground mb-3" aria-hidden="true" />
          <p className="font-medium">{t('pages.reminders.empty.title')}</p>
          <p className="text-sm text-muted-foreground mt-1">
            {t('pages.reminders.empty.description')}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {shown.slice(0, visible).map(({ latest, ids, read }) => {
            const { title, description, action_url } = latest.reminder_context;
            return (
              <li key={latest.id} className="rounded-xl border bg-card p-4">
                <p className="text-xs text-muted-foreground">
                  {format(new Date(latest.sent_at), 'PP', {
                    locale: locale === 'zh-TW' ? zhTW : enUS,
                  })}
                </p>
                <h2 className="font-semibold leading-snug break-words mt-1">
                  {action_url ? (
                    <a
                      href={action_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-primary hover:underline"
                    >
                      {title}
                    </a>
                  ) : (
                    title
                  )}
                </h2>
                <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
                  {description.replace(/^reminder:\s*/i, '')}
                </p>
                <div className="mt-2 flex gap-2">
                  {view === 'dismissed' ? (
                    <Button
                      variant="outline"
                      className="h-11"
                      disabled={update.isPending}
                      onClick={() => update.mutate({ ids, action: 'unread' })}
                    >
                      {t('pages.reminders.actions.restore')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        className="h-11"
                        disabled={update.isPending}
                        onClick={() => update.mutate({ ids, action: read ? 'unread' : 'read' })}
                      >
                        {read
                          ? t('pages.reminders.actions.mark-unread')
                          : t('pages.reminders.actions.mark-read')}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-11"
                        disabled={update.isPending}
                        onClick={() => update.mutate({ ids, action: 'dismiss' })}
                      >
                        {t('pages.reminders.actions.dismiss')}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {shown.length > visible && (
        <Button
          variant="outline"
          className="h-11 w-full"
          onClick={() => setVisible((n) => n + PAGE_SIZE)}
        >
          {t('pages.reminders.inbox.load-more', { count: shown.length - visible })}
        </Button>
      )}
    </div>
  );
}
