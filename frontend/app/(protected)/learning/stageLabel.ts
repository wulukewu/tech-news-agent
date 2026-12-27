import type { TranslationFunction, TranslationKey } from '@/types/i18n';

/** Stage names come from the API; unknown ones are shown as they are. */
export function stageLabel(t: TranslationFunction, name: string): string {
  const key = `learning.stage-${name}` as TranslationKey;
  const label = t(key);
  return label === key ? name : label;
}
