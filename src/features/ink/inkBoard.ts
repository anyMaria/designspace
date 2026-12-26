import type { Engine } from '@/canvas/Engine';
import type { Platform } from '@/platform/types';
import { isBlockingOverlayOpen } from '@/app/overlayGate';
import { useHistoryStore } from '@/commands/history';
import { added, changed, createRowsCommand, removed } from '@/commands/rowCommands';
import { colors, inkStyle } from '@/design/tokens';
import { isTypingTarget } from '@/lib/isTypingTarget';
import {
  boundsOfAll,
  drawGrowingLine,
  drawInk,
  isInside,
  transformLine,
  type InkLine,
  type Point,
} from '@/lib/ink';
import type { Rect } from '@/lib/geometry';
import { newId } from '@/lib/ids';
import { useBoardStore } from '@/state/boardStore';
import { useInkUiStore, type WritingTool } from '@/state/inkUiStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { InkStroke } from '@/state/types';
import { createEraser, type Eraser } from './eraser';
import { startLine, type GrowingLine } from './growingLine';
import { attachInkInput } from './inkInput';

/** Writing on the open space: two see-through canvases over the map, one with what is written and
 * one with what is happening now, both in step with the map's camera. */

const ACCENT = `#${colors.accent.toString(16)}`;
const MOST_DPR = 2;
/** With so much writing that drawing it takes longer than this, a moving map takes along the picture
 * of it, which is drawn again once the map is still. */
const SLOW_MS = 6;
const STILL_MS = 120;

type Action =
  | { kind: 'line'; growing: GrowingLine }
  | { kind: 'erase'; eraser: Eraser }
  | { kind: 'loop'; loop: Point[] }
  | { kind: 'move'; from: Point; by: Point }
  | { kind: 'scale'; box: Rect; by: number };

function run(platform: Platform, label: string, changes: Parameters<typeof createRowsCommand>[2]) {
  if (changes.length > 0)
    void useHistoryStore.getState().execute(createRowsCommand(platform, label, changes));
}

export const chosenLines = (): InkStroke[] => {
  const { ink } = usePlaygroundStore.getState();
  return [...useInkUiStore.getState().chosen].flatMap((id) => ink.get(id) ?? []);
};

export function removeChosen(platform: Platform): void {
  run(
    platform,
    'Delete writing',
    chosenLines().map((line) => removed('ink', line)),
  );
  useInkUiStore.getState().choose([]);
}

export function colorChosen(platform: Platform, color: string): void {
  run(
    platform,
    'Change the colour',
    chosenLines().flatMap((line) => changed('ink', line.id, { color })),
  );
}

export function attachInkBoard(platform: Platform, engine: Engine): () => void {
  const map = engine.element;
  const around = map?.parentElement;
  if (!map || !around) return () => undefined;

  const makeCanvas = (zIndex: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.dataset.ink = zIndex === 2 ? 'written' : 'now';
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      zIndex: String(zIndex), // the map itself is 1
      pointerEvents: 'none',
    });
    map.append(canvas);
    return canvas;
  };
  const written = makeCanvas(2);
  const now = makeCanvas(3);

  let action: Action | null = null;
  let space = false;
  let frame = 0;
  let stale = true;
  let drawMs = 0;
  /** The camera `written` was drawn with. */
  let drawnAt = { x: 0, y: 0, zoom: 1 };
  let still = 0;

  const ui = () => useInkUiStore.getState();
  const lines = (): Map<string, InkStroke> => usePlaygroundStore.getState().ink;
  const toBoard = (p: Point): Point => engine.screenToWorld(p.x, p.y) ?? { x: 0, y: 0 };
  const zoom = (): number => engine.camera.zoom;

  // ------------------------------------------------------------------------------- Drawing

  function prepare(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const dpr = Math.min(MOST_DPR, window.devicePixelRatio || 1);
    const [w, h] = [map!.clientWidth, map!.clientHeight];
    const [pw, ph] = [Math.round(w * dpr), Math.round(h * dpr)];
    if (canvas.width !== pw || canvas.height !== ph)
      Object.assign(canvas, { width: pw, height: ph });
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    const { x, y } = engine.camera.worldToScreen(0, 0, w, h);
    const scale = dpr * zoom();
    ctx.setTransform(scale, 0, 0, scale, x * dpr, y * dpr);
    return ctx;
  }

  function view(): Rect {
    const box = map!.getBoundingClientRect();
    const a = toBoard({ x: box.left, y: box.top });
    return { x: a.x, y: a.y, w: box.width / zoom(), h: box.height / zoom() };
  }

  /** The chosen lines as they are while they are dragged or made larger. */
  function chosenNow(): InkStroke[] {
    const list = chosenLines();
    if (action?.kind === 'move') {
      const { by } = action;
      return list.map((line) => transformLine(line, by));
    }
    if (action?.kind === 'scale') {
      const { by, box } = action;
      return list.map((line) => transformLine(line, { x: 0, y: 0 }, by, box));
    }
    return list;
  }

  function draw(): void {
    frame = 0;
    const { visible, chosen, tool } = ui();
    if (stale) {
      stale = false;
      const start = performance.now();
      const ctx = prepare(written);
      const { x, y } = engine.camera;
      drawnAt = { x, y, zoom: zoom() };
      written.style.transform = '';
      const moving = action?.kind === 'move' || action?.kind === 'scale';
      let shown: Iterable<InkLine> = lines().values();
      if (moving) shown = [...lines().values()].filter((l) => !chosen.has(l.id));
      if (action?.kind === 'erase') {
        const { left } = action.eraser;
        shown = [...lines().values()].flatMap((l) => left.get(l) ?? [l]);
      }
      if (ctx && visible) drawInk(ctx, shown, view());
      drawMs = performance.now() - start;
    }
    const ctx = prepare(now);
    if (!ctx || !visible) return;
    const px = 1 / zoom();
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = ACCENT;
    if (action?.kind === 'line') drawGrowingLine(ctx, action.growing.line);
    if (action?.kind === 'erase') {
      ctx.beginPath();
      const { at, radius } = action.eraser;
      ctx.arc(at.x, at.y, radius, 0, 2 * Math.PI);
      ctx.stroke();
    }
    if (action?.kind === 'loop') {
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.beginPath();
      for (const p of action.loop) ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (tool === 'lasso' && chosen.size > 0) {
      const list = chosenNow();
      if (action?.kind === 'move' || action?.kind === 'scale') drawInk(ctx, list);
      const box = boundsOfAll(list);
      if (box) {
        const half = (inkStyle.handlePx / 2) * px;
        ctx.strokeRect(box.x, box.y, box.w, box.h);
        ctx.fillStyle = ACCENT;
        ctx.fillRect(box.x + box.w - half, box.y + box.h - half, 2 * half, 2 * half);
      }
    }
  }
  function redraw(all: boolean): void {
    stale ||= all;
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function onCamera(): void {
    window.clearTimeout(still);
    if (drawMs <= SLOW_MS || action) return redraw(true);
    const scale = zoom() / drawnAt.zoom;
    const dx = (drawnAt.x - engine.camera.x) * zoom();
    const dy = (drawnAt.y - engine.camera.y) * zoom();
    written.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
    still = window.setTimeout(() => redraw(true), STILL_MS);
    redraw(false);
  }

  // ------------------------------------------------------------------------------- Writing

  function takeChosen(at: Point): Action | null {
    const box = boundsOfAll(chosenLines());
    if (!box) return null;
    const near = (inkStyle.handlePx * 1.5) / zoom();
    if (Math.hypot(at.x - box.x - box.w, at.y - box.y - box.h) <= near)
      return { kind: 'scale', box, by: 1 };
    const inside = at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
    return inside ? { kind: 'move', from: at, by: { x: 0, y: 0 } } : null;
  }

  function begin(tool: WritingTool, screen: Point, pressure: number): void {
    const at = toBoard(screen);
    if (tool === 'eraser') {
      const eraser = createEraser(at, 1 / zoom());
      action = { kind: 'erase', eraser };
      redraw(eraser.rub(lines().values(), at));
    } else if (tool === 'lasso') {
      action = takeChosen(at);
      if (!action) {
        ui().choose([]);
        action = { kind: 'loop', loop: [at] };
      }
    } else {
      const growing = startLine(1 / zoom(), () => redraw(false));
      growing.add(at, pressure);
      action = { kind: 'line', growing };
    }
    redraw(false);
  }

  function extend(screen: Point, pressure: number): void {
    const at = toBoard(screen);
    if (action?.kind === 'line') action.growing.add(at, pressure);
    else if (action?.kind === 'erase') {
      if (action.eraser.rub(lines().values(), at)) redraw(true);
    } else if (action?.kind === 'loop') action.loop.push(at);
    else if (action?.kind === 'move')
      action.by = { x: at.x - action.from.x, y: at.y - action.from.y };
    else if (action?.kind === 'scale') {
      const { box } = action;
      const size = Math.max((at.x - box.x) / box.w, (at.y - box.y) / box.h);
      action.by = Math.max(0.1, Math.min(10, size));
    }
    redraw(action?.kind === 'move' || action?.kind === 'scale');
  }

  function end(): void {
    const done = action;
    const moved = done?.kind === 'move' || done?.kind === 'scale' ? chosenNow() : [];
    action = null;
    const boardId = usePlaygroundStore.getState().inkBoardId;
    if (done?.kind === 'line') {
      done.growing.stop();
      const createdAt = new Date().toISOString();
      if (boardId)
        run(platform, 'Write', [
          added('ink', { id: newId(), boardId, createdAt, ...done.growing.line }),
        ]);
    } else if (done?.kind === 'erase') {
      const { left } = done.eraser;
      run(
        platform,
        'Erase',
        [...lines().values()].flatMap((line) => {
          const pieces = left.get(line);
          // As old as the line it was, so it stays under what was written over it.
          return pieces
            ? [
                removed('ink', line),
                ...pieces.map((p) => added('ink', { ...line, ...p, id: newId() })),
              ]
            : [];
        }),
      );
    } else if (done?.kind === 'loop') {
      ui().choose([...lines().values()].filter((l) => isInside(l, done.loop)).map((l) => l.id));
    } else if (moved.length > 0) {
      run(
        platform,
        done?.kind === 'move' ? 'Move writing' : 'Resize writing',
        moved.flatMap(({ id, points, width }) => changed('ink', id, { points, width })),
      );
    }
    redraw(true);
  }

  function cancel(): void {
    if (action?.kind === 'line') action.growing.stop();
    action = null;
    redraw(true);
  }

  const detach = attachInkInput(around, map, {
    isWriting: () => ui().tool !== null,
    toolFor: (e) => {
      const { tool, visible, hasPen, lastTool, setTool, penSeen } = ui();
      if (e.pointerType === 'pen') {
        penSeen();
        if (e.button === 5 || e.buttons & 32) return visible ? 'eraser' : null; // its other end
        if (e.button !== 0) return null;
        if (tool) return tool;
        // On a board the Pencil writes at once. In the Library, and while the writing is hidden, it
        // is a pointer.
        const { boards, currentBoardId } = useBoardStore.getState();
        if (!visible || boards.get(currentBoardId ?? '')?.kind !== 'board') return null;
        setTool(lastTool);
        return lastTool;
      }
      if (e.pointerType === 'touch') return hasPen ? null : tool;
      return e.button === 0 && !space ? tool : null;
    },
    begin,
    extend,
    end,
    cancel,
  });

  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Space') space = e.type === 'keydown' && !isTypingTarget(e.target);
  }
  function onDelete(e: KeyboardEvent): void {
    if ((e.key !== 'Delete' && e.key !== 'Backspace') || isTypingTarget(e.target)) return;
    if (ui().chosen.size === 0 || isBlockingOverlayOpen()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    removeChosen(platform);
  }
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  window.addEventListener('keydown', onDelete, true);

  engine.setOverlay({
    bounds: () => (ui().visible ? boundsOfAll(lines().values()) : null),
    paint: (ctx) => ui().visible && drawInk(ctx, lines().values()),
  });
  const offCamera = engine.camera.subscribe(onCamera);
  const offInk = usePlaygroundStore.subscribe((s, prev) => {
    if (s.ink === prev.ink) return;
    if (s.inkBoardId !== prev.inkBoardId) ui().setTool(null);
    redraw(true);
  });
  const offUi = useInkUiStore.subscribe((s, prev) => {
    // What is chosen on the map would be in the way of the hand.
    if (s.tool && !prev.tool) useLibraryStore.getState().clearSelection();
    map.style.cursor = s.tool ? 'crosshair' : '';
    redraw(true);
  });
  const resize = new ResizeObserver(() => redraw(true));
  resize.observe(map);
  redraw(true);

  return () => {
    detach();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onKey);
    window.removeEventListener('keydown', onDelete, true);
    engine.setOverlay(null);
    offCamera();
    offInk();
    offUi();
    resize.disconnect();
    cancelAnimationFrame(frame);
    window.clearTimeout(still);
    ui().setTool(null);
    written.remove();
    now.remove();
  };
}
