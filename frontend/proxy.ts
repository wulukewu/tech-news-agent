import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { normalizeLegacyUrl } from '@/lib/utils/legacy-path';

export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  normalizeLegacyUrl(url);
  if (url.pathname === request.nextUrl.pathname || url.pathname.startsWith('//')) {
    return NextResponse.next();
  }
  return NextResponse.redirect(url, 308);
}

export const config = {
  matcher: [
    '/app/:path*',
    '/dashboard/:path*',
    '/recommendations',
    '/settings',
    '/setting',
    '/profile',
    '/preferences',
    '/system-status',
    '/analytics',
    '/settings/analytics',
    '/settings/reminders/history',
  ],
};
