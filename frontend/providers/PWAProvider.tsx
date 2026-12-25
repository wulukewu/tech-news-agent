'use client';

import React, { useEffect } from 'react';
import { usePWA } from '@/hooks/usePWA';
import { OfflineIndicator } from '@/components/ui/offline-indicator';

interface PWAProviderProps {
  children: React.ReactNode;
}

/**
 * PWA Provider component
 * Handles PWA initialization, service worker registration, and global PWA features
 */
export function PWAProvider({ children }: PWAProviderProps) {
  const { registerServiceWorker, isOffline } = usePWA();

  useEffect(() => {
    // Register service worker on mount
    registerServiceWorker();

    // Handle service worker updates
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Reload the page when a new service worker takes control
        window.location.reload();
      });
    }
  }, [registerServiceWorker]);

  return (
    <>
      {children}

      {/* Global PWA components */}
      <OfflineIndicator variant="toast" />
    </>
  );
}
