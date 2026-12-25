import { formatDistanceToNow } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';

export function relativeTime(value: string, locale: string): string {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return formatDistanceToNow(date, { addSuffix: true, locale: locale === 'zh-TW' ? zhTW : enUS });
}
