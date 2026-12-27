'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { Sun, Moon, Monitor, Check } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { SettingsHeader } from '@/components/layout';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

export default function AppearancePage() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const themes = [
    {
      id: 'light',
      name: t('theme.light'),
      description: t('pages.appearance.light-theme'),
      icon: Sun,
    },
    {
      id: 'dark',
      name: t('theme.dark'),
      description: t('pages.appearance.dark-theme'),
      icon: Moon,
    },
    {
      id: 'system',
      name: t('theme.system'),
      description: t('pages.appearance.system-theme'),
      icon: Monitor,
    },
  ];

  return (
    <div className="space-y-6">
      <SettingsHeader
        title={t('pages.appearance.title')}
        description={t('pages.appearance.description')}
      />

      {!mounted ? (
        <Skeleton className="h-52 rounded-lg" />
      ) : (
        <div
          className="grid gap-3 sm:grid-cols-3"
          role="group"
          aria-label={t('pages.appearance.theme')}
        >
          {themes.map(({ id, name, description, icon: Icon }) => {
            const isSelected = theme === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setTheme(id)}
                className={cn(
                  'relative flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition-colors sm:flex-col sm:items-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  isSelected ? 'border-primary bg-primary/10' : 'bg-card hover:bg-muted'
                )}
              >
                <ThemePreview id={id} />
                <Icon className="h-5 w-5 flex-shrink-0 sm:hidden" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{name}</span>
                  <span className={cn('block text-sm', !isSelected && 'text-muted-foreground')}>
                    {description}
                  </span>
                </span>
                {isSelected && (
                  <Check
                    className="h-5 w-5 shrink-0 rounded-full bg-primary p-1 text-primary-foreground sm:absolute sm:right-6 sm:top-6"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** A small page drawn in the theme it selects; "system" is half and half */
function ThemePreview({ id }: { id: string }) {
  const page = (dark: boolean) => (
    <span
      className={cn('flex h-full flex-1 flex-col gap-1.5 p-3', dark && 'dark')}
      style={{ background: 'hsl(var(--background))' }}
    >
      <span className="h-1.5 w-1/3 rounded-full bg-signal-gradient" />
      <span className="flex flex-1 flex-col gap-1.5 rounded-lg border bg-card p-2">
        <span className="h-2 w-2/3 rounded-full bg-foreground/80" />
        <span className="h-1.5 w-full rounded-full bg-muted-foreground/50" />
        <span className="mt-auto h-2 w-2/5 rounded-full bg-primary" />
      </span>
    </span>
  );
  return (
    <span
      className="hidden h-24 w-full overflow-hidden rounded-lg border sm:flex"
      aria-hidden="true"
    >
      {id !== 'dark' && <span className="theme-light flex flex-1">{page(false)}</span>}
      {id !== 'light' && page(true)}
    </span>
  );
}
