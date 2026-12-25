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
        <div className="grid gap-3" role="group" aria-label={t('pages.appearance.theme')}>
          {themes.map(({ id, name, description, icon: Icon }) => {
            const isSelected = theme === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setTheme(id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  isSelected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-card hover:bg-muted'
                )}
              >
                <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{name}</span>
                  <span className={cn('block text-sm', !isSelected && 'text-muted-foreground')}>
                    {description}
                  </span>
                </span>
                {isSelected && <Check className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
