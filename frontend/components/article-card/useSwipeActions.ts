import { useState, type TouchEvent } from 'react';

const MAX_OFFSET = 120;
const TRIGGER_OFFSET = 80;

interface SwipeActions {
  enabled: boolean;
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
}

/** Horizontal swipe on touch screens: right saves the article, left marks it read. */
export function useSwipeActions({ enabled, onSwipeRight, onSwipeLeft }: SwipeActions) {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);

  return {
    offset,
    swiping,
    handlers: {
      onTouchStart: (e: TouchEvent) => {
        if (!enabled) return;
        setStart({ x: e.touches[0].clientX, y: e.touches[0].clientY });
      },
      onTouchMove: (e: TouchEvent) => {
        if (!start) return;
        const dx = e.touches[0].clientX - start.x;
        const dy = e.touches[0].clientY - start.y;
        if (!swiping && !(Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10)) return;
        setSwiping(true);
        setOffset(Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, dx)));
      },
      onTouchEnd: () => {
        if (offset > TRIGGER_OFFSET) onSwipeRight();
        if (offset < -TRIGGER_OFFSET) onSwipeLeft();
        setStart(null);
        setSwiping(false);
        setOffset(0);
      },
    },
  };
}
