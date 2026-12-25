'use client';

import { LayoutGrid, List, Rows } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/contexts/I18nContext';

export type ViewMode = 'card' | 'list' | 'compact';

interface ViewModeSelectorProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

export function ViewModeSelector({ value, onChange }: ViewModeSelectorProps) {
  const { t } = useI18n();
  const modes: { value: ViewMode; icon: React.ReactNode; label: string }[] = [
    {
      value: 'card',
      icon: <LayoutGrid className="h-4 w-4" />,
      label: t('articles-page.view-card'),
    },
    {
      value: 'compact',
      icon: <List className="h-4 w-4" />,
      label: t('articles-page.view-compact'),
    },
    { value: 'list', icon: <Rows className="h-4 w-4" />, label: t('articles-page.view-list') },
  ];

  return (
    <div className="flex items-center gap-1 border rounded-md p-0.5 bg-background">
      {modes.map((mode) => (
        <Button
          key={mode.value}
          variant="ghost"
          size="sm"
          onClick={() => onChange(mode.value)}
          className={cn(
            'h-11 w-11 px-0',
            value === mode.value && 'bg-primary text-primary-foreground shadow-sm'
          )}
          aria-label={mode.label}
          aria-pressed={value === mode.value}
        >
          <span className="transition-colors duration-150">{mode.icon}</span>
        </Button>
      ))}
    </div>
  );
}
