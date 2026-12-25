'use client';

import { Badge } from '@/components/ui/badge';
import { Hash, Globe } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';

export function PlatformBadge({ platform }: { platform: 'web' | 'discord' }) {
  const { t } = useI18n();
  const Icon = platform === 'discord' ? Hash : Globe;
  return (
    <Badge
      variant="secondary"
      className={
        platform === 'discord'
          ? 'flex items-center gap-1 text-xs bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 border-0'
          : 'flex items-center gap-1 text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border-0'
      }
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {platform === 'discord' ? 'Discord' : t('chat.platform-web')}
    </Badge>
  );
}
