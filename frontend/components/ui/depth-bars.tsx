'use client';

import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

interface DepthBarsProps {
  /** Technical depth, 1 (introductory) to 5 (expert). */
  value: number;
  className?: string;
}

const LEVELS = [1, 2, 3, 4, 5];

/** Technical depth shown as signal strength, so it cannot be mistaken for a star rating. */
export function DepthBars({ value, className }: DepthBarsProps) {
  const { t } = useI18n();
  const label = t('depth.label', { value });

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-flex h-4 shrink-0 items-end gap-[3px]', className)}
    >
      {LEVELS.map((level) => (
        <span
          key={level}
          className={cn(
            'w-1 rounded-full',
            level <= value ? 'bg-gradient-to-t from-signal to-primary' : 'bg-foreground/15'
          )}
          style={{ height: `${25 + level * 15}%` }}
        />
      ))}
    </span>
  );
}
