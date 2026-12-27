'use client';

import { cn } from '@/lib/utils';

interface FilterTabsProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  className?: string;
}

/** Underlined filters above a list */
export function FilterTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: FilterTabsProps<T>) {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-5 overflow-x-auto', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'min-h-11 shrink-0 whitespace-nowrap border-b-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            option.value === value
              ? 'border-primary font-semibold text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          {option.label}
          {option.count !== undefined && (
            <span
              className={cn(
                'ml-1.5 rounded-full px-2 py-0.5 text-xs tabular-nums',
                option.value === value
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              {option.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
