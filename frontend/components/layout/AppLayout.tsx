'use client';

import React from 'react';
import { cn } from '@/lib/utils';

interface AppLayoutProps {
  children: React.ReactNode;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

export function AppLayout({ children, header, footer, className }: AppLayoutProps) {
  return (
    <div className={cn('min-h-screen flex flex-col bg-background', className)}>
      {header && (
        <header
          id="app-header"
          className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60"
        >
          <div className="container mx-auto">{header}</div>
        </header>
      )}

      <main className="flex-1 flex flex-col min-w-0 pt-4 md:pt-0" id="main-content" tabIndex={-1}>
        <div className="flex-1 flex flex-col p-4 lg:p-6">{children}</div>
      </main>

      {footer && (
        <footer className="border-t bg-background/95 backdrop-blur hidden lg:block">
          <div className="container mx-auto">{footer}</div>
        </footer>
      )}
    </div>
  );
}
