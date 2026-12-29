import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ViewMode } from '../components/ViewModeSelector';
import type { SortOption } from '../components/SortSelector';

export type ArticleTab = 'all' | 'recommended';

export interface ArticleFilterState {
  tab: ArticleTab;
  categories: string[];
  search: string;
  /** Minimum technical depth, 0 means any */
  depth: number;
  sort: SortOption;
  view: ViewMode;
}

/** Filter state lives in the URL so it survives reloads and can be shared */
export function useArticleFilters() {
  const searchParams = useSearchParams();

  const filters = useMemo<ArticleFilterState>(() => {
    const depth = Number(searchParams.get('depth'));
    const view = searchParams.get('view');
    return {
      tab: searchParams.get('tab') === 'recommended' ? 'recommended' : 'all',
      categories: searchParams.getAll('category'),
      search: searchParams.get('q') ?? '',
      depth: depth >= 2 && depth <= 5 ? depth : 0,
      sort: searchParams.get('sort') === 'tinkering' ? 'tinkering' : 'latest',
      view: view === 'list' || view === 'card' ? view : 'compact',
    };
  }, [searchParams]);

  const update = useCallback((changes: Partial<ArticleFilterState>) => {
    // Read the live URL so two quick clicks don't overwrite each other
    const params = new URLSearchParams(window.location.search);
    const set = (key: string, value: string, fallback: string) =>
      value === fallback ? params.delete(key) : params.set(key, value);

    if (changes.tab !== undefined) set('tab', changes.tab, 'all');
    if (changes.search !== undefined) set('q', changes.search.trim(), '');
    if (changes.depth !== undefined) set('depth', String(changes.depth), '0');
    if (changes.sort !== undefined) set('sort', changes.sort, 'latest');
    if (changes.view !== undefined) set('view', changes.view, 'compact');
    if (changes.categories !== undefined) {
      params.delete('category');
      changes.categories.forEach((category) => params.append('category', category));
    }

    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  }, []);

  return { filters, update };
}
