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
          ? 'flex items-center gap-1 text-xs bg-signal/10 text-signal border-0'
          : 'flex items-center gap-1 text-xs bg-info/10 text-info border-0'
      }
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {platform === 'discord' ? 'Discord' : t('chat.platform-web')}
    </Badge>
  );
}
