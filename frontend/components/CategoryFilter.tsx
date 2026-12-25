'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

interface CategoryFilterProps {
  categories: string[];
  /** Empty means "all" */
  selectedCategories: string[];
  onToggleCategory: (category: string) => void;
  onClearAll: () => void;
  loading?: boolean;
}

export function CategoryFilter({
  categories,
  selectedCategories,
  onToggleCategory,
  onClearAll,
  loading = false,
}: CategoryFilterProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  if (loading) {
    return (
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-11 w-24 flex-shrink-0 animate-pulse rounded-full bg-muted" />
        ))}
      </div>
    );
  }

  if (categories.length === 0) return null;

  const chip = (label: string, pressed: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'min-h-[44px] flex-shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        pressed
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-card/70 text-muted-foreground hover:border-signal/60 hover:text-foreground'
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        <div
          role="group"
          aria-label={t('buttons.filter-by-category')}
          className={cn(
            'flex min-w-0 flex-1 gap-2',
            expanded
              ? 'flex-wrap'
              : 'overflow-x-auto pr-8 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]'
          )}
        >
          {chip(t('ui.all'), selectedCategories.length === 0, onClearAll)}
          {categories.map((category) =>
            chip(category, selectedCategories.includes(category), () => onToggleCategory(category))
          )}
        </div>
        <Button
          variant="ghost"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="h-11 flex-shrink-0 gap-1 px-3"
        >
          {expanded ? t('buttons.collapse') : t('articles-page.more-categories')}
          <ChevronDown className={cn('h-4 w-4', expanded && 'rotate-180')} aria-hidden="true" />
        </Button>
      </div>

      {selectedCategories.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="break-words">
            {t('articles-page.filtered-by', { names: selectedCategories.join(' / ') })}
          </span>
          <Button variant="link" onClick={onClearAll} className="h-11 px-1">
            {t('articles-page.clear-categories')}
          </Button>
        </div>
      )}
    </div>
  );
}
