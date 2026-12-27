import type { CSSProperties } from 'react';

// First match wins, so specific topics come before broad ones.
const TONES: [RegExp, string][] = [
  [/security|infosec/i, 'security'],
  [/\bAI\b|machine learning|data science/i, 'ai-ml'],
  [/database/i, 'database'],
  [/cloud|devops|\bSRE\b/i, 'devops'],
  [/web|javascript|typescript|front-?end/i, 'web-dev'],
  [/mobile/i, 'mobile'],
  [/architecture|system design/i, 'cloud'],
  [/programming language|open source|tools/i, 'blockchain'],
  [/news|official|aggregator/i, 'tech-news'],
];

/** Tinted chip colors for a feed category. The CSS variables adapt to the theme. */
export function categoryTone(category: string): CSSProperties {
  const tone = TONES.find(([pattern]) => pattern.test(category))?.[1] ?? 'default';
  return {
    backgroundColor: `hsl(var(--category-${tone}) / 0.14)`,
    color: `hsl(var(--category-${tone}))`,
  };
}
