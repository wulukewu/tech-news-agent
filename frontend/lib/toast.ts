export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  description?: string;
  duration: number;
}

interface ToastOptions {
  description?: string;
  duration?: number;
}

const MAX_VISIBLE = 3;
const EMPTY: ToastItem[] = [];

let items: ToastItem[] = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();

function update(next: ToastItem[]) {
  items = next;
  listeners.forEach((listener) => listener());
}

function show(kind: ToastKind, message: string, options: ToastOptions = {}): number {
  const id = nextId++;
  // Errors stay longer: they usually ask the reader to do something.
  const duration = options.duration ?? (kind === 'error' ? 8000 : 4000);
  const others = items.filter((item) => item.message !== message || item.kind !== kind);
  update(
    [...others, { id, kind, message, description: options.description, duration }].slice(
      -MAX_VISIBLE
    )
  );
  return id;
}

export const toast = {
  success: (message: string, options?: ToastOptions) => show('success', message, options),
  error: (message: string, options?: ToastOptions) => show('error', message, options),
  info: (message: string, options?: ToastOptions) => show('info', message, options),
  dismiss: (id?: number) =>
    update(id === undefined ? EMPTY : items.filter((item) => item.id !== id)),
};

export const toastStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => items,
  getServerSnapshot: () => EMPTY,
};
