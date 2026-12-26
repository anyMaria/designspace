import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PageNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { create } from 'zustand';
import { createEraser, eraserRadius, type Eraser } from '@/features/ink/eraser';
import { startLine, type GrowingLine } from '@/features/ink/growingLine';
import { colors } from '@/design/tokens';
import {
  boundsOf,
  boundsOfAll,
  drawGrowingLine,
  drawInk,
  NO_PRESSURE,
  type InkLine,
  type Point,
} from '@/lib/ink';
import { DRAWING_WIDTH } from '@/lib/tiptap/pageNodes';
import { useInkUiStore, type PageTool } from '@/state/inkUiStore';

/** Writing by hand anywhere on a notebook page (docs/PATCH_4_PLAN.md, part 5). What is written goes
 * into the drawing that is there, or into a new one between the text. Everything is measured in units
 * of `DRAWING_WIDTH`, from the left of the text and the top of what scrolls. */

/** Drawings show this instead of their lines while the eraser moves. */
export const useErasing = create<{ shown: ReadonlyMap<InkLine[], InkLine[]> }>(() => ({
  shown: new Map(),
}));

/** What a tap is for: opening, ticking, choosing. */
const NOT_PAPER =
  'button, a, input, textarea, label, summary, .ds-page-item, .ds-item-link, .ds-page-chips';
const ACCENT = `#${colors.accent.toString(16)}`;
/** Free room under the last line of a drawing, which is also where the next line goes on. */
const ROOM = 80;
/** A canvas can't be much taller than this on an iPad. */
const MAX_HEIGHT = 2800;
/** A pointer that moved less than this was a tap. */
const TAP_PX = 5;
/** So far beside the text it is still on the page. */
const BESIDE_PX = 24;
const PALM_MS = 500;

interface Drawing {
  pos: number;
  node: PageNode;
  top: number;
  bottom: number;
}
type Action =
  | { kind: 'line'; growing: GrowingLine; from: Point }
  | { kind: 'erase'; on: (Drawing & { eraser: Eraser })[]; at: Point };

const strokesOf = (node: PageNode): InkLine[] => node.attrs.strokes as InkLine[];
const isBlank = (node: PageNode): boolean =>
  node.type.name === 'paragraph' && node.content.size === 0;

export function attachPageInk(
  scroll: HTMLElement,
  canvas: HTMLCanvasElement,
  editor: Editor,
): () => void {
  const ui = () => useInkUiStore.getState();
  let active: { id: number; type: string; x: number; y: number; writes: boolean } | null = null;
  let action: Action | null = null;
  /** Finished lines, until the page shows them itself. */
  let settling: InkLine[] = [];
  let lastPen = -Infinity;
  const palms = new Set<number>();
  /** Two fingers move the page while one finger writes. */
  const pan = new Map<number, number>();
  let frame = 0;

  /** While a tool is chosen the page can't be typed on: an iPad turns what the Pencil writes over a
   * text field into typed text, and only fields that can't be changed are left alone. A line that is
   * being written is finished first. */
  let locked = false;
  function lock(): void {
    const should = ui().pageTool !== null;
    if (should === locked || active || editor.isDestroyed) return;
    locked = should;
    const field = document.activeElement;
    if (should && field instanceof HTMLElement && scroll.contains(field)) field.blur();
    editor.setEditable(!should, false);
    const title = titleField();
    if (title) title.readOnly = should;
  }
  const titleField = () => scroll.querySelector<HTMLInputElement>('.ds-page__title');
  const stopLocking = useInkUiStore.subscribe(lock);

  // ------------------------------------------------------------------------------- Measuring

  const column = (): DOMRect => editor.view.dom.getBoundingClientRect();
  const unit = (): number => DRAWING_WIDTH / (column().width || DRAWING_WIDTH);
  const topOf = (y: number): number =>
    (y - scroll.getBoundingClientRect().top + scroll.scrollTop) * unit();
  function toPage(e: { clientX: number; clientY: number }): Point {
    const x = (e.clientX - column().left) * unit();
    return { x: Math.max(0, Math.min(DRAWING_WIDTH, x)), y: topOf(e.clientY) };
  }
  function measure(pos: number): { top: number; bottom: number } {
    const dom = editor.view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return { top: 0, bottom: 0 };
    const box = (dom.querySelector('.ds-drawing > canvas') ?? dom).getBoundingClientRect();
    return { top: topOf(box.top), bottom: topOf(box.bottom) };
  }
  function drawings(): Drawing[] {
    const list: Drawing[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'drawing') list.push({ pos, node, ...measure(pos) });
    });
    return list;
  }
  const drawingAt = (y: number): Drawing | undefined =>
    drawings().find((d) => y >= d.top && y <= d.bottom);

  // ------------------------------------------------------------------------------- Showing

  function draw(): void {
    frame = 0;
    const box = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [Math.round(box.width * dpr), Math.round(box.height * dpr)];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!action && settling.length === 0) return;
    const scale = dpr / unit();
    const paper = scroll.getBoundingClientRect();
    ctx.beginPath();
    ctx.rect(0, (paper.top - box.top) * dpr, w, paper.height * dpr);
    ctx.save();
    ctx.clip();
    ctx.translate((column().left - box.left) * dpr, (paper.top - box.top - scroll.scrollTop) * dpr);
    ctx.scale(scale, scale);
    drawInk(ctx, settling);
    if (action?.kind === 'line' && active?.writes) drawGrowingLine(ctx, action.growing.line);
    if (action?.kind === 'erase') {
      ctx.beginPath();
      ctx.arc(action.at.x, action.at.y, eraserRadius(unit()), 0, 2 * Math.PI);
      ctx.lineWidth = 1.5 * unit();
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
    }
    ctx.restore();
  }
  function redraw(): void {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  // ------------------------------------------------------------------------------- Saving

  /** Every line is a step of its own to undo, however fast they follow each other. */
  function change(edit: (tr: Transaction) => void): void {
    const { tr } = editor.state;
    closeHistory(tr);
    edit(tr);
    editor.view.dispatch(tr);
  }

  function saveLine(line: InkLine, from: Point): void {
    const box = boundsOf(line);
    /** The line as it is in a drawing whose top is at `top`. */
    const inside = (top: number): { line: InkLine; bottom: number } => {
      const down = Math.max(0, top - box.y); // Written over text: it goes under it.
      const points = line.points.map((v, i) =>
        i % 3 === 1 ? Math.round((v - top + down) * 10) / 10 : v,
      );
      return { line: { ...line, points }, bottom: box.y + box.h - top + down };
    };
    const addTo = ({ pos, node, top }: Drawing): void => {
      const { line: mine, bottom } = inside(top);
      const height = Math.min(
        Math.max(MAX_HEIGHT, node.attrs.height as number),
        Math.max(node.attrs.height as number, Math.ceil(bottom + ROOM)),
      );
      change((tr) =>
        tr.setNodeMarkup(pos, undefined, { height, strokes: [...strokesOf(node), mine] }),
      );
    };

    const here = drawingAt(from.y);
    if (here) return addTo(here);

    const blocks: Drawing[] = [];
    editor.state.doc.forEach((node, pos) => void blocks.push({ pos, node, ...measure(pos) }));
    let i = blocks.length - 1;
    while (i > 0 && blocks[i].top > from.y) i--;
    // Empty lines above it are free paper.
    let last = i;
    while (last >= 0 && isBlank(blocks[last].node)) last--;
    const above = blocks[last] as Drawing | undefined;
    if (above?.node.type.name === 'drawing' && box.y + box.h - above.top + ROOM <= MAX_HEIGHT)
      return addTo(above);

    const top = above ? above.bottom : (blocks[0]?.top ?? 0);
    const { line: mine, bottom } = inside(top);
    const start = above ? above.pos + above.node.nodeSize : 0;
    const end = last < i ? blocks[i].pos + blocks[i].node.nodeSize : start;
    const node = editor.schema.nodes.drawing.create({
      strokes: [mine],
      height: Math.min(MAX_HEIGHT, Math.ceil(bottom + ROOM)),
    });
    change((tr) => tr.replaceWith(start, end, node));
  }

  function saveErased(on: (Drawing & { eraser: Eraser })[]): void {
    const touched = on.filter((d) => d.eraser.left.size > 0);
    if (touched.length === 0) return;
    change((tr) => {
      for (const { pos, node, eraser } of touched.reverse()) {
        // Another device may have changed the page meanwhile.
        if (editor.state.doc.nodeAt(pos)?.attrs.strokes !== node.attrs.strokes) continue;
        const strokes = strokesOf(node).flatMap((line) => eraser.left.get(line) ?? [line]);
        const box = boundsOfAll(strokes);
        if (!box) tr.delete(pos, pos + node.nodeSize);
        else {
          const height = Math.min(node.attrs.height as number, Math.ceil(box.y + box.h + ROOM));
          tr.setNodeMarkup(pos, undefined, { height, strokes });
        }
      }
    });
  }

  // ------------------------------------------------------------------------------- Writing

  function rub(e: { clientX: number; clientY: number }): void {
    if (action?.kind !== 'erase') return;
    const at = toPage(e);
    action.at = at;
    let changed = false;
    for (const d of action.on)
      if (d.eraser.rub(strokesOf(d.node), { x: at.x, y: at.y - d.top })) changed = true;
    if (changed)
      useErasing.setState({
        shown: new Map(
          action.on.map((d) => [
            strokesOf(d.node),
            strokesOf(d.node).flatMap((line) => d.eraser.left.get(line) ?? [line]),
          ]),
        ),
      });
  }

  function begin(e: PointerEvent, tool: PageTool): void {
    const at = toPage(e);
    const { pageTool, lastTool, setPageTool } = ui();
    active = {
      id: e.pointerId,
      type: e.pointerType,
      x: e.clientX,
      y: e.clientY,
      writes: tool === 'eraser' || drawingAt(at.y) !== undefined,
    };
    if (tool === 'eraser') {
      const on = drawings().map((d) => ({
        ...d,
        eraser: createEraser({ x: at.x, y: at.y - d.top }, unit()),
      }));
      action = { kind: 'erase', on, at };
      rub(e);
    } else {
      const growing = startLine(unit(), redraw);
      growing.add(at, pressureOf(e));
      action = { kind: 'line', growing, from: at };
      if (active.writes && !pageTool) setPageTool(lastTool);
    }
  }

  function stopAction(): void {
    if (action?.kind === 'line') action.growing.stop();
    action = null;
    active = null;
    useErasing.setState({ shown: new Map() });
    lock();
    redraw();
  }

  function finish(e: PointerEvent): void {
    const done = action;
    const writes = active?.writes ?? false;
    if (done?.kind === 'line' && writes) {
      const { line } = done.growing;
      settling.push(line);
      saveLine(line, done.from);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          settling = settling.filter((x) => x !== line);
          redraw();
        }),
      );
    } else if (done?.kind === 'erase') saveErased(done.on);
    stopAction();
    if (done && !writes) typeAt(e.clientX, e.clientY);
  }

  /** A tap that is not on a drawing puts the text cursor there. */
  function typeAt(left: number, top: number): void {
    ui().setPageTool(null);
    const title = titleField();
    if (title?.contains(document.elementFromPoint(left, top))) return title.focus();
    const { view, state } = editor;
    const box = view.dom.lastElementChild?.getBoundingClientRect();
    const at = view.posAtCoords({ left, top });
    const below = !at || (box !== undefined && top > box.bottom);
    editor.commands.setTextSelection(below ? state.doc.content.size : at.pos);
    view.focus();
  }

  // ------------------------------------------------------------------------------- Pointers

  const pressureOf = (e: PointerEvent): number =>
    e.pointerType === 'pen' ? e.pressure : NO_PRESSURE;
  function take(e: PointerEvent): void {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  }

  function toolFor(e: PointerEvent): PageTool | null {
    const { pageTool, lastTool, hasPen, penSeen } = ui();
    if (e.pointerType === 'pen') {
      penSeen();
      if (e.button === 5 || e.buttons & 32) return 'eraser'; // its other end
      return e.button === 0 ? (pageTool ?? lastTool) : null;
    }
    if (e.pointerType === 'touch') return hasPen ? null : pageTool;
    return e.button === 0 ? pageTool : null;
  }

  function onDown(e: PointerEvent): void {
    const field = (e.target as Element).closest(NOT_PAPER);
    if (field && !(locked && field === titleField())) return;
    const isTouch = e.pointerType === 'touch';
    if (e.pointerType === 'pen') lastPen = performance.now();
    if (isTouch && (active?.type === 'pen' || performance.now() - lastPen < PALM_MS)) {
      palms.add(e.pointerId);
      return take(e);
    }
    if (isTouch && (pan.size > 0 || active?.type === 'touch')) {
      if (active) pan.set(active.id, active.y);
      pan.set(e.pointerId, e.clientY);
      stopAction();
      return take(e);
    }
    if (active) return take(e);
    const { left, right } = column();
    if (e.clientX < left - BESIDE_PX || e.clientX > right + BESIDE_PX) return;
    const tool = toolFor(e);
    if (!tool) return;
    take(e);
    try {
      scroll.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is gone already; its end arrives anyway.
    }
    begin(e, tool);
    redraw();
  }

  function onMove(e: PointerEvent): void {
    if (palms.has(e.pointerId)) return take(e);
    const y = pan.get(e.pointerId);
    if (y !== undefined) {
      take(e);
      scroll.scrollTop -= (e.clientY - y) / pan.size;
      pan.set(e.pointerId, e.clientY);
      return;
    }
    if (active?.id !== e.pointerId) return;
    take(e);
    if (!active.writes && Math.hypot(e.clientX - active.x, e.clientY - active.y) > TAP_PX) {
      active.writes = true;
      // The keyboard goes away, and the tools appear.
      editor.view.dom.blur();
      const { pageTool, lastTool, setPageTool } = ui();
      if (!pageTool) setPageTool(lastTool);
    }
    const all = e.getCoalescedEvents?.() ?? [];
    for (const p of all.length > 0 ? all : [e])
      if (action?.kind === 'line') action.growing.add(toPage(p), pressureOf(p));
      else rub(p);
    redraw();
  }

  function onUp(e: PointerEvent): void {
    if (e.pointerType === 'pen') lastPen = performance.now();
    if (palms.delete(e.pointerId) || pan.delete(e.pointerId)) return take(e);
    if (active?.id !== e.pointerId) return;
    take(e);
    if (e.type === 'pointercancel') stopAction();
    else finish(e);
  }

  /** Safari scrolls, chooses text and turns handwriting into typed text with the Pencil, unless the
   * touch itself is stopped. */
  function onTouch(e: TouchEvent): void {
    const isPencil =
      locked &&
      [...e.changedTouches].some(
        (t) => (t as Touch & { touchType?: string }).touchType === 'stylus',
      ) &&
      !(e.target as Element).closest('button, a, .ds-page-item');
    if ((active || palms.size > 0 || pan.size > 0 || isPencil) && e.cancelable) e.preventDefault();
  }
  function onMenu(e: Event): void {
    if (active) e.preventDefault();
  }

  const capture = { capture: true };
  scroll.addEventListener('pointerdown', onDown, capture);
  scroll.addEventListener('pointermove', onMove, capture);
  scroll.addEventListener('pointerup', onUp, capture);
  scroll.addEventListener('pointercancel', onUp, capture);
  scroll.addEventListener('contextmenu', onMenu, capture);
  scroll.addEventListener('touchstart', onTouch, { capture: true, passive: false });
  scroll.addEventListener('touchmove', onTouch, { capture: true, passive: false });
  scroll.addEventListener('scroll', redraw);
  return () => {
    stopLocking();
    stopAction();
    if (locked && !editor.isDestroyed) editor.setEditable(true, false);
    cancelAnimationFrame(frame);
    scroll.removeEventListener('pointerdown', onDown, capture);
    scroll.removeEventListener('pointermove', onMove, capture);
    scroll.removeEventListener('pointerup', onUp, capture);
    scroll.removeEventListener('pointercancel', onUp, capture);
    scroll.removeEventListener('contextmenu', onMenu, capture);
    scroll.removeEventListener('touchstart', onTouch, capture);
    scroll.removeEventListener('touchmove', onTouch, capture);
    scroll.removeEventListener('scroll', redraw);
    ui().setPageTool(null);
  };
}
