/** Fingers on the map. One finger moves the view, two zoom, a tap is a click, two quick taps are a
 * double-click and holding still is a right-click. Only what `grabs` says is dragged.
 *
 * The map's own input was written for a mouse and stays that way: touches are stopped before they
 * reach it, and what they mean is sent on as mouse events. A finger that grabbed something is let
 * through as it is. */

export interface TouchInputOptions {
  /** Whether a finger here takes hold of something (a chosen card, a handle). */
  grabs(clientX: number, clientY: number): boolean;
  panBy(dx: number, dy: number): void;
  zoomBy(factor: number, clientX: number, clientY: number): void;
  /** Whether the view keeps gliding after a flick. */
  glides?(): boolean;
  /** The last finger that moved the view was lifted. */
  onPanEnd?(): void;
}

const SLOP = 8;
const HOLD = 500;
const DOUBLE_TAP = 450;
const DOUBLE_TAP_DISTANCE = 30;
/** The browser's own mouse events for a tap come first, so nothing they close was just opened. */
const AFTER_MOUSE = 40;
const SLOWEST_GLIDE = 0.02; // px per ms
const GLIDE_DECAY = 0.004; // per ms

interface Point {
  x: number;
  y: number;
}
type Mode = 'idle' | 'tap' | 'pan' | 'pinch' | 'grab' | 'held';

export function attachTouchInput(container: HTMLElement, options: TouchInputOptions): () => void {
  const fingers = new Map<number, Point>();
  /** Events made here, which must pass. */
  const own = new WeakSet<Event>();
  let mode: Mode = 'idle';
  let start: Point = { x: 0, y: 0 };
  let target: EventTarget = container;
  let moved = false;
  let pinch = { distance: 1, middle: { x: 0, y: 0 } };
  let holdTimer = 0;
  let lastTap = { at: -Infinity, x: 0, y: 0 };
  let lastTouch = -Infinity;
  let speed = { x: 0, y: 0, at: 0 };
  let glide = 0;

  function send(type: string, at: Point, init: PointerEventInit = {}): void {
    const all = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: at.x,
      clientY: at.y,
      ...init,
    };
    const event = type.startsWith('pointer')
      ? new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, ...all })
      : new MouseEvent(type, all);
    own.add(event);
    target.dispatchEvent(event);
  }

  function stopGlide(): void {
    cancelAnimationFrame(glide);
    glide = 0;
  }
  function startGlide(): void {
    if (!options.glides?.() || performance.now() - speed.at > 60) return;
    let last = performance.now();
    const step = (now: number): void => {
      const dt = now - last;
      last = now;
      options.panBy(speed.x * dt, speed.y * dt);
      const slower = Math.exp(-GLIDE_DECAY * dt);
      speed = { ...speed, x: speed.x * slower, y: speed.y * slower };
      glide = Math.hypot(speed.x, speed.y) > SLOWEST_GLIDE ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  }

  function measurePinch(): typeof pinch {
    const [a, b] = [...fingers.values()];
    return {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  function letGo(pointerId: number): void {
    send('pointercancel', start, { pointerId, pointerType: 'touch' });
  }

  function hold(pointerId: number): void {
    if (mode === 'grab') letGo(pointerId);
    mode = 'held';
    send('contextmenu', start, { button: 2 });
  }

  function tapped(at: Point, now: number): void {
    const near = Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < DOUBLE_TAP_DISTANCE;
    if (now - lastTap.at < DOUBLE_TAP && near) {
      lastTap = { at: -Infinity, x: 0, y: 0 };
      setTimeout(() => send('dblclick', at), AFTER_MOUSE);
    } else lastTap = { at: now, ...at };
  }

  function onDown(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || own.has(e)) return;
    stopGlide();
    lastTouch = performance.now();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) {
      start = { x: e.clientX, y: e.clientY };
      target = e.target ?? container;
      moved = false;
      clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => hold(e.pointerId), HOLD);
      if (options.grabs(e.clientX, e.clientY)) {
        mode = 'grab';
        return;
      }
      mode = 'tap';
    } else if (fingers.size === 2) {
      clearTimeout(holdTimer);
      if (mode === 'grab') letGo([...fingers.keys()][0]);
      mode = 'pinch';
      pinch = measurePinch();
    }
    e.stopImmediatePropagation();
  }

  function onMove(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || own.has(e)) return;
    const before = fingers.get(e.pointerId);
    if (!before) return;
    lastTouch = performance.now();
    const now = { x: e.clientX, y: e.clientY };
    fingers.set(e.pointerId, now);
    if (!moved && Math.hypot(now.x - start.x, now.y - start.y) > SLOP) {
      moved = true;
      clearTimeout(holdTimer);
      if (mode === 'tap') {
        mode = 'pan';
        speed = { x: 0, y: 0, at: lastTouch };
      }
    }
    if (mode === 'grab') return;
    e.stopImmediatePropagation();
    if (mode === 'pan') {
      const [dx, dy] = [now.x - before.x, now.y - before.y];
      options.panBy(dx, dy);
      const dt = Math.max(1, lastTouch - speed.at);
      const weight = Math.min(1, dt / 40);
      speed = {
        x: speed.x + (dx / dt - speed.x) * weight,
        y: speed.y + (dy / dt - speed.y) * weight,
        at: lastTouch,
      };
    } else if (mode === 'pinch' && fingers.size >= 2) {
      const next = measurePinch();
      options.panBy(next.middle.x - pinch.middle.x, next.middle.y - pinch.middle.y);
      options.zoomBy(next.distance / pinch.distance, next.middle.x, next.middle.y);
      pinch = next;
    }
  }

  function onUp(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || own.has(e) || !fingers.delete(e.pointerId)) return;
    lastTouch = performance.now();
    clearTimeout(holdTimer);
    const ended = mode;
    const at = { x: e.clientX, y: e.clientY };
    const isTap = !moved && e.type === 'pointerup';
    if (fingers.size > 0) {
      // One finger stays after zooming: it goes on moving the view.
      if (ended === 'pinch' && fingers.size === 1) {
        mode = 'pan';
        speed = { x: 0, y: 0, at: lastTouch };
      }
      e.stopImmediatePropagation();
      return;
    }
    mode = 'idle';
    if (ended === 'grab') {
      if (isTap) tapped(at, e.timeStamp);
      return; // the map's own logic finishes the drag
    }
    e.stopImmediatePropagation();
    if (ended === 'tap' && isTap) {
      send('pointermove', at);
      send('pointerdown', at, { buttons: 1 });
      send('pointerup', at);
      tapped(at, e.timeStamp);
    } else if (ended === 'pan') {
      startGlide();
      options.onPanEnd?.();
    }
  }

  /** The browser's own "leave" after every touch would undo what the tap just pointed at. */
  function onLeave(e: PointerEvent): void {
    if (e.pointerType === 'touch' && !own.has(e)) e.stopImmediatePropagation();
  }
  /** Browsers make a double-click of two taps as well. */
  function onDoubleClick(e: MouseEvent): void {
    if (!own.has(e) && performance.now() - lastTouch < 1000) e.stopImmediatePropagation();
  }

  const capture = { capture: true };
  container.addEventListener('pointerdown', onDown, capture);
  container.addEventListener('pointermove', onMove, capture);
  container.addEventListener('pointerup', onUp, capture);
  container.addEventListener('pointercancel', onUp, capture);
  container.addEventListener('pointerleave', onLeave, capture);
  container.addEventListener('dblclick', onDoubleClick, capture);
  return () => {
    stopGlide();
    clearTimeout(holdTimer);
    container.removeEventListener('pointerdown', onDown, capture);
    container.removeEventListener('pointermove', onMove, capture);
    container.removeEventListener('pointerup', onUp, capture);
    container.removeEventListener('pointercancel', onUp, capture);
    container.removeEventListener('pointerleave', onLeave, capture);
    container.removeEventListener('dblclick', onDoubleClick, capture);
  };
}
