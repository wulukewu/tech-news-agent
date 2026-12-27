/** Hints for article selection, independent of source subscriptions. */
export const TOPIC_KEYS = [
  'ai',
  'web',
  'code',
  'cloud',
  'systems',
  'security',
  'tools',
  'industry',
] as const;
export type Topic = (typeof TOPIC_KEYS)[number];
