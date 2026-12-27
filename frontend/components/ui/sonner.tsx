'use client';

import { useSyncExternalStore } from 'react';
import * as ToastPrimitive from '@radix-ui/react-toast';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useI18n } from '@/contexts/I18nContext';
import { toast, toastStore, type ToastKind } from '@/lib/toast';
import { cn } from '@/lib/utils';

const ICONS: Record<ToastKind, { icon: typeof Info; className: string }> = {
  success: { icon: CheckCircle2, className: 'text-success' },
  error: { icon: AlertCircle, className: 'text-destructive' },
  info: { icon: Info, className: 'text-signal' },
};

export function Toaster() {
  const { t } = useI18n();
  const items = useSyncExternalStore(
    toastStore.subscribe,
    toastStore.getSnapshot,
    toastStore.getServerSnapshot
  );

  return (
    <ToastPrimitive.Provider swipeDirection="right" label={t('toast.region')}>
      {items.map((item) => {
        const { icon: Icon, className } = ICONS[item.kind];
        return (
          <ToastPrimitive.Root
            key={item.id}
            type={item.kind === 'error' ? 'foreground' : 'background'}
            duration={item.duration}
            onOpenChange={(open) => {
              if (!open) toast.dismiss(item.id);
            }}
            className="surface flex items-start gap-3 rounded-lg border bg-card py-3 pl-4 pr-2 text-card-foreground shadow-lg animate-in fade-in-0 slide-in-from-bottom-2"
          >
            <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', className)} aria-hidden="true" />
            <div className="min-w-0 flex-1 py-0.5">
              <ToastPrimitive.Title className="break-words text-sm font-medium">
                {item.message}
              </ToastPrimitive.Title>
              {item.description && (
                <ToastPrimitive.Description className="mt-1 break-words text-sm text-muted-foreground">
                  {item.description}
                </ToastPrimitive.Description>
              )}
            </div>
            <ToastPrimitive.Close
              aria-label={t('toast.close')}
              className="-my-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
      <ToastPrimitive.Viewport className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[100] flex flex-col gap-2 outline-none sm:left-auto sm:right-6 sm:w-96" />
    </ToastPrimitive.Provider>
  );
}
