import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const REDIRECTS: Record<string, string> = {
  '/app/settings': '/app/settings/notifications',
  '/app/setting': '/app/settings/notifications',
  '/app/profile': '/app/settings/account',
  '/app/preferences': '/app/settings/preferences',
  '/app/system-status': '/app/settings/system-status',
  '/app/analytics': '/app/settings/account',
  '/app/settings/analytics': '/app/settings/account',
  '/app/settings/reminders/history': '/app/reminders',
};

export function middleware(request: NextRequest) {
  let pathname = request.nextUrl.pathname;

  if (pathname.startsWith('/dashboard')) {
    pathname = pathname.replace('/dashboard', '/app');
  }

  const target = REDIRECTS[pathname] ?? pathname;
  if (target === request.nextUrl.pathname) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = target;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    '/app/settings',
    '/app/setting',
    '/app/profile',
    '/app/preferences',
    '/app/system-status',
    '/app/analytics',
    '/app/settings/analytics',
    '/app/settings/reminders/history',
    '/dashboard/:path*',
  ],
};
