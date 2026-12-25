import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';

const redirectOf = (path: string) =>
  middleware(new NextRequest(`http://localhost${path}`)).headers.get('location');

describe('middleware redirects', () => {
  it.each([
    ['/app/profile', '/app/settings/account'],
    ['/app/preferences', '/app/settings/preferences'],
    ['/app/system-status', '/app/settings/system-status'],
    ['/app/analytics', '/app/settings/account'],
    ['/app/settings/analytics', '/app/settings/account'],
    ['/app/settings', '/app/settings/notifications'],
    ['/dashboard/preferences', '/app/settings/preferences'],
  ])('sends %s to %s and keeps the query string', (from, to) => {
    expect(redirectOf(`${from}?tab=a&x=1`)).toBe(`http://localhost${to}?tab=a&x=1`);
  });

  it('leaves current pages alone', () => {
    expect(redirectOf('/app/settings/account')).toBeNull();
  });
});
