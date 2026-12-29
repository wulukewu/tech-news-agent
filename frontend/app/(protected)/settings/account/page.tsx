'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BookMarked, BookOpenCheck, ExternalLink, Rss } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Progress } from '@/components/ui/progress';
import { ErrorMessage } from '@/components/ui/error-message';
import { SettingsHeader } from '@/components/layout';
import { useUser } from '@/contexts/UserContext';
import { useI18n } from '@/contexts/I18nContext';
import { apiClient } from '@/lib/api/client';

interface UserStats {
  reading_list_count: number;
  subscriptions_count: number;
  articles_read_count: number;
}

export default function AccountPage() {
  const { user } = useUser();
  const { t } = useI18n();
  const {
    data: stats,
    error,
    refetch,
  } = useQuery({
    queryKey: ['user-stats'],
    queryFn: async () => (await apiClient.get<UserStats>('/api/auth/me/stats')).data,
    staleTime: 0,
  });

  const displayName = user?.username || user?.discordId;
  const readRate =
    stats && stats.reading_list_count > 0
      ? Math.round((stats.articles_read_count / stats.reading_list_count) * 100)
      : null;

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('settings.account.title')}
        description={t('settings.account.description')}
      />

      {!user ? (
        <Skeleton className="h-32 rounded-lg" />
      ) : (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-center gap-4">
              <Avatar className="h-16 w-16">
                {user.avatar && <AvatarImage src={user.avatar} alt={displayName} />}
                <AvatarFallback className="text-xl">
                  {displayName?.[0]?.toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-[10rem] flex-1">
                <h2 className="truncate text-lg font-semibold">{displayName}</h2>
                <p className="break-all text-xs text-muted-foreground">Discord {user.discordId}</p>
              </div>
              <Button variant="outline" asChild className="min-h-[44px]">
                <a
                  href="https://discord.com/channels/@me"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('settings.account.open-discord')}
                </a>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('settings.account.discord-managed')}</p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('settings.account.statistics')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <ErrorMessage message={t('settings.account.stats-failed')} onRetry={() => refetch()} />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 sm:gap-4">
                {[
                  {
                    icon: Rss,
                    label: t('nav.subscriptions'),
                    value: stats?.subscriptions_count,
                    href: '/subscriptions',
                  },
                  {
                    icon: BookMarked,
                    label: t('nav.reading-list'),
                    value: stats?.reading_list_count,
                    href: '/reading-list?status=all',
                  },
                  {
                    icon: BookOpenCheck,
                    label: t('settings.account.articles-read'),
                    value: stats?.articles_read_count,
                    href: '/reading-list?status=read',
                  },
                ].map(({ icon: Icon, label, value, href }) => (
                  <Link
                    key={label}
                    href={href}
                    className="flex flex-col items-center gap-1 rounded-lg bg-muted/50 p-3 text-center hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span className="text-xs text-muted-foreground">{label}</span>
                    {value === undefined ? (
                      <Skeleton className="h-8 w-10" />
                    ) : (
                      <span className="text-2xl font-bold">{value}</span>
                    )}
                  </Link>
                ))}
              </div>
              {stats && readRate !== null && (
                <div className="space-y-2">
                  <p className="text-sm">
                    {t('settings.account.read-rate', {
                      read: stats.articles_read_count,
                      total: stats.reading_list_count,
                      rate: readRate,
                    })}
                  </p>
                  <Progress
                    value={readRate}
                    className="h-2"
                    aria-label={t('settings.account.read-rate-label')}
                  />
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
