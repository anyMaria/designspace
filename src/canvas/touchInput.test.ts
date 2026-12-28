import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachTouchInput } from './touchInput';

/** jsdom has no PointerEvent. */
class FakePointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? '';
  }
}

let element: HTMLElement;
let grabs: boolean;
let detach: () => void;
const panBy = vi.fn();
const zoomBy = vi.fn();
/** What the map's own mouse logic gets to see. */
let seen: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  panBy.mockReset();
  zoomBy.mockReset();
  grabs = false;
  seen = [];
  element = document.createElement('div');
  detach = attachTouchInput(element, { grabs: () => grabs, panBy, zoomBy });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'dblclick', 'contextmenu'])
    element.addEventListener(type, (e) =>
      seen.push(e instanceof FakePointerEvent ? `${type}:${e.pointerType}` : type),
    );
});
afterEach(() => {
  detach();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function touch(type: string, x: number, y: number, pointerId = 1): void {
  element.dispatchEvent(
    new FakePointerEvent(type, {
      pointerId,
      pointerType: 'touch',
      clientX: x,
      clientY: y,
      bubbles: true,
    }),
  );
}
function tap(x: number, y: number): void {
  touch('pointerdown', x, y);
  touch('pointerup', x, y);
}

describe('fingers on the map', () => {
  it('a tap is a click', () => {
    tap(10, 10);
    expect(seen).toEqual(['pointerdown:mouse', 'pointerup:mouse']);
  });

  it('two taps are a double-click', () => {
    tap(10, 10);
    tap(12, 11);
    vi.runAllTimers();
    expect(seen.filter((s) => s === 'dblclick')).toHaveLength(1);
  });

  it('one finger moves the view, and is not a click', () => {
    touch('pointerdown', 10, 10);
    touch('pointermove', 40, 10);
    touch('pointermove', 60, 15);
    touch('pointerup', 60, 15);
    expect(panBy).toHaveBeenLastCalledWith(20, 5);
    expect(seen).toEqual([]);
  });

  it('two fingers zoom around their middle', () => {
    touch('pointerdown', 100, 100, 1);
    touch('pointerdown', 200, 100, 2);
    touch('pointermove', 300, 100, 2);
    expect(zoomBy).toHaveBeenCalledWith(2, 200, 100);
    expect(panBy).toHaveBeenCalledWith(50, 0);
  });

  it('a finger that holds something is left to the map', () => {
    grabs = true;
    touch('pointerdown', 10, 10);
    touch('pointermove', 50, 10);
    touch('pointerup', 50, 10);
    expect(panBy).not.toHaveBeenCalled();
    expect(seen).toEqual(['pointerdown:touch', 'pointerup:touch']);
  });

  it('a second finger lets go of what the first one held', () => {
    grabs = true;
    touch('pointerdown', 10, 10, 1);
    touch('pointerdown', 90, 10, 2);
    expect(seen).toEqual(['pointerdown:touch', 'pointercancel:touch']);
  });

  it('holding still opens the menu, and is not also a click', () => {
    touch('pointerdown', 10, 10);
    vi.advanceTimersByTime(600);
    touch('pointerup', 10, 10);
    expect(seen).toEqual(['contextmenu']);
  });
});
