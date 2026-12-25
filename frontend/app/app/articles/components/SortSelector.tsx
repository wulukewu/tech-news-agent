'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useI18n } from '@/contexts/I18nContext';

export type SortOption = 'latest' | 'tinkering';

interface SortSelectorProps {
  value: SortOption;
  onChange: (sort: SortOption) => void;
}

export function SortSelector({ value, onChange }: SortSelectorProps) {
  const { t } = useI18n();

  return (
    <Select value={value} onValueChange={(next) => onChange(next as SortOption)}>
      <SelectTrigger className="h-11 w-[9.5rem] text-sm" aria-label={t('articles-page.sort-label')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="latest">{t('articles-page.sort-latest')}</SelectItem>
        <SelectItem value="tinkering">{t('articles-page.sort-depth')}</SelectItem>
      </SelectContent>
    </Select>
  );
}
