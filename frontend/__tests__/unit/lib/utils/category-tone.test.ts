import { describe, expect, it } from 'vitest';
import { categoryTone } from '@/lib/utils/category-tone';

describe('categoryTone', () => {
  it.each([
    ['AI & Machine Learning', 'ai-ml'],
    ['Cybersecurity & InfoSec', 'security'],
    ['Cloud Native, DevOps & SRE', 'devops'],
    ['TypeScript & JavaScript Ecosystem', 'web-dev'],
    ['Architecture & System Design', 'cloud'],
    ['Something else', 'default'],
  ])('%s uses the %s color', (category, tone) => {
    expect(categoryTone(category).color).toBe(`hsl(var(--category-${tone}))`);
  });
});
