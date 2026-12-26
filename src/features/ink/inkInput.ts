import type { Point } from '@/lib/ink';
import type { WritingTool } from '@/state/inkUiStore';

/** Pencil, finger and mouse on a board while writing. It listens on the element around the map, before
 * the map's own input (`touchInput`, `input`) sees anything: what writes is stopped here, and the
 * rest goes on to move the board as always. */

export interface InkInputHost {
  /** What this pointer does when it goes down here; null = it is not for writing. */
  toolFor: (e: PointerEvent) => WritingTool | null;
  /** The owner is writing: a double tap makes no note and holding still opens no menu. */
  isWriting: () => boolean;
  /** One finger writes; false once a Pencil was used here, and then fingers move the board. */
  begin: (tool: WritingTool, at: Point, pressure: number) => void;
  extend: (at: Point, pressure: number) => void;
  end: () => void;
  cancel: () => void;
}

/** The side of the hand rests on the screen a little longer than the Pencil. */
const PALM_MS = 500;

export function attachInkInput(
  around: HTMLElement,
  map: HTMLElement,
  host: InkInputHost,
): () => void {
  let active: { id: number; type: string; down: PointerEvent } | null = null;
  let lastPen = -Infinity;
  const palms = new Set<number>();
  /** Fingers that move the board. */
  const moving = new Set<number>();
  /** The first finger of a pinch, sent on after all. */
  const replayed = new WeakSet<Event>();

  const stop = (e: Event): void => {
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  const pressureOf = (e: PointerEvent): number => (e.pointerType === 'pen' ? e.pressure : 0.5);

  function onDown(e: PointerEvent): void {
    if (!map.contains(e.target as Node) || replayed.has(e)) return;
    // A tap that `touchInput` sends on as a mouse click: nothing is chosen while writing.
    if (!e.isTrusted) {
      if (host.isWriting()) stop(e);
      return;
    }
    const isTouch = e.pointerType === 'touch';
    if (e.pointerType === 'pen') lastPen = performance.now();
    if (isTouch && (active?.type === 'pen' || performance.now() - lastPen < PALM_MS)) {
      palms.add(e.pointerId);
      stop(e);
      return;
    }
    if (isTouch && active?.type === 'touch') {
      // A second finger: this is a pinch, not a line.
      const first = active.down;
      active = null;
      host.cancel();
      const again = new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId: first.pointerId,
        pointerType: 'touch',
        isPrimary: true,
        clientX: first.clientX,
        clientY: first.clientY,
      });
      replayed.add(again);
      if (around.hasPointerCapture(first.pointerId)) around.releasePointerCapture(first.pointerId);
      moving.add(first.pointerId).add(e.pointerId);
      (first.target ?? map).dispatchEvent(again);
      return;
    }
    if (active) return stop(e);
    const tool = isTouch && moving.size > 0 ? null : host.toolFor(e);
    if (!tool) {
      if (isTouch) moving.add(e.pointerId);
      return;
    }
    stop(e);
    active = { id: e.pointerId, type: e.pointerType, down: e };
    try {
      around.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is gone already; its end arrives anyway.
    }
    host.begin(tool, { x: e.clientX, y: e.clientY }, pressureOf(e));
  }

  function onMove(e: PointerEvent): void {
    if (palms.has(e.pointerId)) return stop(e);
    if (active?.id === e.pointerId && active.type === e.pointerType) {
      stop(e);
      // Every point the screen measured, not only one a frame.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length > 0 ? all : [e])
        host.extend({ x: p.clientX, y: p.clientY }, pressureOf(p));
      return;
    }
    // The mouse shows no names and connections of what is under it while writing.
    if (e.pointerType !== 'touch' && e.buttons === 0 && map.contains(e.target as Node))
      if (host.isWriting()) e.stopImmediatePropagation();
  }

  function onUp(e: PointerEvent): void {
    if (e.pointerType === 'pen') lastPen = performance.now();
    moving.delete(e.pointerId);
    if (palms.delete(e.pointerId)) return stop(e);
    if (active?.id !== e.pointerId || active.type !== e.pointerType) return;
    stop(e);
    active = null;
    if (e.type === 'pointercancel') host.cancel();
    else host.end();
  }

  function onOther(e: Event): void {
    if (host.isWriting() && map.contains(e.target as Node)) stop(e);
  }
  /** Safari scrolls and selects with the Pencil unless the touch itself is stopped. */
  function onTouch(e: TouchEvent): void {
    if (active && e.cancelable) e.preventDefault();
  }

  const capture = { capture: true };
  around.addEventListener('pointerdown', onDown, capture);
  around.addEventListener('pointermove', onMove, capture);
  around.addEventListener('pointerup', onUp, capture);
  around.addEventListener('pointercancel', onUp, capture);
  around.addEventListener('dblclick', onOther, capture);
  around.addEventListener('contextmenu', onOther, capture);
  around.addEventListener('touchstart', onTouch, { capture: true, passive: false });
  around.addEventListener('touchmove', onTouch, { capture: true, passive: false });
  return () => {
    around.removeEventListener('pointerdown', onDown, capture);
    around.removeEventListener('pointermove', onMove, capture);
    around.removeEventListener('pointerup', onUp, capture);
    around.removeEventListener('pointercancel', onUp, capture);
    around.removeEventListener('dblclick', onOther, capture);
    around.removeEventListener('contextmenu', onOther, capture);
    around.removeEventListener('touchstart', onTouch, capture);
    around.removeEventListener('touchmove', onTouch, capture);
  };
}
