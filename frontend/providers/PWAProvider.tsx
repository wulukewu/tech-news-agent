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
      // The first install also fires this event; only an update needs a reload.
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) window.location.reload();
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
