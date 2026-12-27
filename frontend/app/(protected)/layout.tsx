'use client';

import { usePathname } from 'next/navigation';
import { BottomNav, hasBottomNav } from '@/components/BottomNav';
import { Navigation } from '@/components/Navigation';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { AppLayout, DocumentTitle } from '@/components/layout';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <ProtectedRoute>
      <AppLayout
        header={<Navigation />}
        className={hasBottomNav(pathname) ? 'pb-20 lg:pb-0' : undefined}
      >
        <DocumentTitle />
        {children}
      </AppLayout>
      <BottomNav />
    </ProtectedRoute>
  );
}
