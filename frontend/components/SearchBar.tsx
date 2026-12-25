'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/contexts/I18nContext';

interface SearchBarProps {
  /** Callback when search query changes (debounced) */
  onSearch: (query: string) => void;
  /** Current query, e.g. restored from the URL */
  value?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Debounce delay in milliseconds */
  debounceMs?: number;
  /** Additional CSS classes */
  className?: string;
  /** Show loading indicator */
  isLoading?: boolean;
}

/** Search input with debounced changes and a clear button */
export function SearchBar({
  onSearch,
  value = '',
  placeholder,
  debounceMs = 300,
  className,
  isLoading = false,
}: SearchBarProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState(value);
  const sent = useRef(value);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  // Follow outside changes (e.g. "clear filters") without undoing what is being typed
  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setQuery(value);
    }
  }, [value]);

  useEffect(() => {
    if (query === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = query;
      onSearchRef.current(query);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [query, debounceMs]);

  const clear = () => {
    setQuery('');
    sent.current = '';
    onSearch('');
  };

  const label = t('forms.placeholders.search-articles').replace('...', '');

  return (
    <div className={cn('relative flex w-full items-center', className)} role="search">
      <Search
        className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && clear()}
        placeholder={placeholder || t('forms.placeholders.search-articles')}
        aria-label={label}
        aria-describedby={isLoading ? 'search-loading' : undefined}
        className="h-11 pl-9 pr-12 [&::-webkit-search-cancel-button]:hidden"
      />
      {query && !isLoading && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={clear}
          className="absolute right-0 h-11 w-11"
          aria-label={t('pages.articles.empty-clear-search')}
        >
          <X className="h-4 w-4" />
        </Button>
      )}
      {isLoading && (
        <div className="absolute right-3" role="status" aria-live="polite" id="search-loading">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <span className="sr-only">{t('ui.search')}</span>
        </div>
      )}
    </div>
  );
}
