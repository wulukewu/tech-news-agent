'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, isSameDay } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { Bell, CheckCheck, Settings } from 'lucide-react';
import { FilterTabs, Page, PageHeader, ROW_LIST } from '@/components/layout';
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

/** Consecutive reminders of the same local day, in the order given */
function byDay(groups: ReminderGroup[]): [string, ReminderGroup[]][] {
  const days: [string, ReminderGroup[]][] = [];
  for (const group of groups) {
    const last = days[days.length - 1];
    if (last && isSameDay(new Date(last[0]), new Date(group.latest.sent_at))) last[1].push(group);
    else days.push([group.latest.sent_at, [group]]);
  }
  return days;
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
    <Page>
      <PageHeader
        title={t('pages.reminders.title')}
        description={t('pages.reminders.inbox.intro')}
        actions={
          <Button variant="outline" className="h-11" asChild>
            <Link href="/app/settings/reminders">
              <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('pages.reminders.inbox.settings-link')}
            </Link>
          </Button>
        }
      />

      <div className="flex items-center justify-between gap-x-3 border-b">
        <FilterTabs
          label={t('pages.reminders.inbox.filter')}
          value={view}
          options={VIEWS.map((item) => ({
            value: item,
            label: tr(t, `pages.reminders.filters.${item}`),
            count: item === 'unread' && source === 'all' && query.data ? unread.length : undefined,
          }))}
          onChange={(next) => {
            setView(next);
            setVisible(PAGE_SIZE);
          }}
          className="-mb-px"
        />
        {view === 'unread' && unread.length > 0 && (
          <Button
            variant="ghost"
            className="h-11 px-2"
            disabled={update.isPending}
            onClick={() =>
              update.mutate({ ids: unread.flatMap((group) => group.ids), action: 'read' })
            }
          >
            <CheckCheck className="h-4 w-4 sm:mr-2" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t('pages.reminders.actions.read-all')}</span>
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
        <div className="space-y-6">
          {byDay(shown.slice(0, visible)).map(([day, dayGroups]) => (
            <section key={day}>
              <h2 className="mb-2 text-sm font-medium text-muted-foreground">
                {format(new Date(day), 'PPP', { locale: locale === 'zh-TW' ? zhTW : enUS })}
              </h2>
              <ul className={ROW_LIST}>
                {dayGroups.map(({ latest, ids, read }) => {
                  const { title, description, action_url } = latest.reminder_context;
                  return (
                    <li
                      key={latest.id}
                      className="flex flex-col gap-x-6 gap-y-1 p-4 sm:flex-row sm:items-start sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <h3 className="break-words font-semibold leading-snug">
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
                        </h3>
                        <p className="mt-1 line-clamp-2 max-w-[80ch] text-sm text-muted-foreground">
                          {description.replace(/^reminder:\s*/i, '')}
                        </p>
                      </div>
                      <div className="-mx-3 flex shrink-0 sm:mx-0">
                        {view === 'dismissed' ? (
                          <Button
                            variant="ghost"
                            className="h-11 px-3"
                            disabled={update.isPending}
                            onClick={() => update.mutate({ ids, action: 'unread' })}
                          >
                            {t('pages.reminders.actions.restore')}
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              className="h-11 px-3"
                              disabled={update.isPending}
                              onClick={() =>
                                update.mutate({ ids, action: read ? 'unread' : 'read' })
                              }
                            >
                              {read
                                ? t('pages.reminders.actions.mark-unread')
                                : t('pages.reminders.actions.mark-read')}
                            </Button>
                            <Button
                              variant="ghost"
                              className="h-11 px-3 text-muted-foreground"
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
            </section>
          ))}
        </div>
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
    </Page>
  );
}
