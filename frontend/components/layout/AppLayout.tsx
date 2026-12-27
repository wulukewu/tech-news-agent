'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { PAGE_WIDTH } from './Page';

interface AppLayoutProps {
  children: React.ReactNode;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

export function AppLayout({ children, header, footer, className }: AppLayoutProps) {
  return (
    <div className={cn('min-h-screen flex flex-col', className)}>
      {header && (
        <header
          id="app-header"
          className="sticky top-0 z-50 w-full border-b border-border/60 bg-background/70 backdrop-blur-xl"
        >
          <div className="px-4 lg:px-6">
            <div className={PAGE_WIDTH}>{header}</div>
          </div>
        </header>
      )}

      <main className="flex-1 flex flex-col min-w-0" id="main-content" tabIndex={-1}>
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
