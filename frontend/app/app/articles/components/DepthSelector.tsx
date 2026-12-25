'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useI18n } from '@/contexts/I18nContext';

export function DepthSelector({
  value,
  onChange,
}: {
  value: number;
  onChange: (depth: number) => void;
}) {
  const { t } = useI18n();

  return (
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger className="h-11 w-[9.5rem] text-sm" aria-label={t('article-card.depth-label')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="0">{t('articles-page.depth-any')}</SelectItem>
        {[3, 4, 5].map((level) => (
          <SelectItem key={level} value={String(level)}>
            {t(`articles-page.depth-${level}` as any)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
