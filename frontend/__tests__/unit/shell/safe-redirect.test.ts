import { describe, expect, it } from 'vitest';
import { safeRedirect } from '@/lib/utils/safe-redirect';

describe('post-login destinations', () => {
  it.each([
    ['/', '/'],
    ['/chat?x=1', '/chat?x=1'],
    ['/app/chat?x=1#answer', '/chat?x=1#answer'],
    ['/dashboard/today?digest=a&digest=b', '/today?digest=a&digest=b'],
    ['/app/recommendations?q=Rust', '/articles?q=Rust&tab=recommended'],
    ['/app/settings', '/settings/notifications'],
  ])('resumes %s at %s', (from, to) => {
    expect(safeRedirect(from)).toBe(to);
  });

  it.each([
    null,
    'https://evil.test',
    '//evil.test',
    '/\\evil.test',
    '/app//evil.test',
    '/app/\\evil.test',
    '/dashboard/..//evil.test',
    '/\t/evil.test',
  ])('falls back to Today for %s', (path) => {
    expect(safeRedirect(path)).toBe('/today');
  });
});
