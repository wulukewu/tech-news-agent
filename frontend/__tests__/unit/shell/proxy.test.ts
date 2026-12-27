import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const request = (path: string) => proxy(new NextRequest(`https://example.org${path}`));

describe('proxy redirects', () => {
  it.each([
    ['/app', '/today'],
    ['/dashboard', '/today'],
    ['/app/profile', '/settings/account'],
    ['/app/preferences', '/settings/preferences'],
    ['/app/system-status', '/settings/system-status'],
    ['/app/analytics', '/settings/account'],
    ['/app/settings/analytics', '/settings/account'],
    ['/app/settings', '/settings/notifications'],
    ['/settings', '/settings/notifications'],
    ['/dashboard/preferences', '/settings/preferences'],
    ['/dashboard/settings/reminders/history', '/reminders'],
    ['/app/chat/abc', '/chat/abc'],
    ['/app/knowledge-graph/Cloud%20Ops', '/knowledge-graph/Cloud%20Ops'],
    ['/app/learning/123', '/learning/123'],
  ])('sends %s to %s and keeps the query string', (from, to) => {
    const response = request(`${from}?tab=a&x=1`);
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(`https://example.org${to}?tab=a&x=1`);
    expect(request(to).headers.get('location')).toBeNull();
  });

  it('keeps the exact order of a saved Discord digest', () => {
    expect(request('/app/today?digest=b&digest=a').headers.get('location')).toBe(
      'https://example.org/today?digest=b&digest=a'
    );
  });

  it.each(['/app/recommendations', '/dashboard/recommendations', '/recommendations'])(
    'opens %s in the recommended tab without dropping filters',
    (path) => {
      const response = request(`${path}?category=AI&category=Cloud`);
      expect(response.headers.get('location')).toBe(
        'https://example.org/articles?category=AI&category=Cloud&tab=recommended'
      );
    }
  );

  it.each(['/', '/today', '/apparel', '/dashboard-preview', '/api/health', '/auth/callback'])(
    'leaves %s alone',
    (path) => {
      expect(request(path).headers.get('location')).toBeNull();
    }
  );
});
