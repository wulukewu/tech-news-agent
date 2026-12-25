'use client';

import { useI18n } from '@/contexts/I18nContext';
import { cn } from '@/lib/utils';

/**
 * Technical depth of an article (1-5). Drawn as bars so it is never mistaken
 * for the user's own star rating.
 */
export function TechDepth({ index }: { index: number }) {
  const { t } = useI18n();
  const level = Math.max(1, Math.min(5, index || 1));
  const name = t(`tinkering-index.level-${level}` as any);

  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
      role="img"
      aria-label={t('article-card.tinkering-aria', { index: level, description: name })}
    >
      <span className="flex items-end gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((step) => (
          <span
            key={step}
            data-filled={step <= level}
            className={cn(
              'w-1 rounded-full',
              step <= level ? 'bg-gradient-to-t from-signal to-primary' : 'bg-foreground/15'
            )}
            style={{ height: `${4 + step * 2.4}px` }}
          />
        ))}
      </span>
      <span aria-hidden="true">
        {t('article-card.depth-label')} {name}
      </span>
    </span>
  );
}
