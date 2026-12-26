import { useLayoutEffect, type RefObject } from 'react';

const MARGIN_PX = 8;

/** How far a box has to move so that all of it can be seen. Its start wins if it doesn't fit. */
export function shiftInto(start: number, size: number, room: number, margin = MARGIN_PX): number {
  const last = Math.max(margin, room - margin - size);
  return Math.min(Math.max(start, margin), last) - start;
}

/** A label beside the pointer or a card stays on the screen, whatever its text or place. */
export function useKeepOnScreen(ref: RefObject<HTMLElement | null>): void {
  // After every render: its text and place come from there.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.translate = '';
    const { left, top, width, height } = el.getBoundingClientRect();
    const dx = shiftInto(left, width, window.innerWidth);
    const dy = shiftInto(top, height, window.innerHeight);
    if (dx || dy) el.style.translate = `${dx}px ${dy}px`;
  });
}
