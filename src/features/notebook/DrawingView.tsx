import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { ChevronsDown, ChevronsUp, PenLine, Trash2 } from 'lucide-react';
import { InkTools } from '@/features/ink/InkControls';
import { IconButton } from '@/design/components';
import { colors, inkStyle } from '@/design/tokens';
import {
  addPoint,
  boundsOfAll,
  drawGrowingLine,
  drawInk,
  NO_PRESSURE,
  touches,
  type InkLine,
  type Point,
} from '@/lib/ink';
import { DRAWING_WIDTH } from '@/lib/tiptap/pageNodes';
import { useInkUiStore } from '@/state/inkUiStore';
import { en } from '@/i18n/en';

const t = en.ink;
const STEP = 160;
const MIN_HEIGHT = 240;
const MAX_HEIGHT = 1600;
const TOOLS = ['pen', 'highlighter', 'eraser'] as const;

type Action = { kind: 'line'; line: InkLine } | { kind: 'erase'; gone: Set<InkLine>; at: Point };

/** A place to draw on a page. It is as wide as the page on every device, so lines are kept in units
 * of `DRAWING_WIDTH`. */
export function DrawingView({ node, editor, getPos, deleteNode }: ReactNodeViewProps) {
  const strokes = node.attrs.strokes as InkLine[];
  const height = node.attrs.height as number;
  const canvas = useRef<HTMLCanvasElement>(null);
  const action = useRef<Action | null>(null);
  const pointer = useRef<number | null>(null);
  // A new one is ready to draw on.
  const [open, setOpen] = useState(strokes.length === 0);
  const [erasing, setErasing] = useState(false);
  const { lastTool, colors: inkColors, widths, hasPen, setColor, setWidth } = useInkUiStore();

  function draw(): void {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [Math.round(el.clientWidth * dpr), Math.round(el.clientHeight * dpr)];
    if (el.width !== w || el.height !== h) Object.assign(el, { width: w, height: h });
    const scale = w / DRAWING_WIDTH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const now = action.current;
    drawInk(ctx, strokes, undefined, (line) =>
      now?.kind === 'erase' && now.gone.has(line) ? 0.2 : 1,
    );
    if (now?.kind === 'line') drawGrowingLine(ctx, now.line);
    if (now?.kind === 'erase') {
      ctx.beginPath();
      ctx.arc(now.at.x, now.at.y, (inkStyle.eraserRadiusPx * dpr) / scale, 0, 2 * Math.PI);
      ctx.lineWidth = dpr / scale;
      ctx.strokeStyle = `#${colors.accent.toString(16)}`;
      ctx.stroke();
    }
  }
  const latest = useRef(draw);
  useEffect(() => {
    latest.current = draw;
    draw();
  });

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const resize = new ResizeObserver(() => latest.current());
    resize.observe(el);
    // Safari scrolls with the Pencil too, unless the touch itself is stopped.
    const onTouch = (e: TouchEvent): void => {
      const touch = e.changedTouches[0] as (Touch & { touchType?: string }) | undefined;
      if (touch?.touchType === 'stylus' || pointer.current !== null) e.preventDefault();
    };
    el.addEventListener('touchstart', onTouch, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: false });
    return () => {
      resize.disconnect();
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('touchmove', onTouch);
    };
  }, []);

  /** Each line is a step of its own to undo, however fast they follow each other. */
  function save(attrs: { strokes?: InkLine[]; height?: number }): void {
    const at = getPos();
    if (at === undefined) return;
    editor.commands.command(({ tr }) => {
      closeHistory(tr);
      tr.setNodeMarkup(at, undefined, { ...node.attrs, ...attrs });
      return true;
    });
  }

  function place(e: { clientX: number; clientY: number }): Point {
    const box = canvas.current!.getBoundingClientRect();
    const scale = DRAWING_WIDTH / box.width;
    return { x: (e.clientX - box.left) * scale, y: (e.clientY - box.top) * scale };
  }
  const perPixel = (): number => DRAWING_WIDTH / (canvas.current?.clientWidth || DRAWING_WIDTH);

  function extend(e: PointerEvent): void {
    const now = action.current;
    const at = place(e);
    if (now?.kind === 'line')
      addPoint(
        now.line.points,
        at,
        e.pointerType === 'pen' ? e.pressure : NO_PRESSURE,
        inkStyle.nearestPx * perPixel(),
      );
    if (now?.kind === 'erase') {
      now.at = at;
      for (const line of strokes)
        if (touches(line, at, inkStyle.eraserRadiusPx * perPixel())) now.gone.add(line);
    }
  }

  function onDown(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (pointer.current !== null) return;
    const isPen = e.pointerType === 'pen';
    if (isPen) useInkUiStore.getState().penSeen();
    if (e.pointerType === 'touch' && hasPen) return; // It scrolls the page.
    const otherEnd = isPen && (e.button === 5 || (e.buttons & 32) !== 0);
    if (e.button !== 0 && !otherEnd) return;
    if (!open) {
      setOpen(true);
      if (!isPen) return;
    }
    e.preventDefault();
    pointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    action.current =
      erasing || otherEnd
        ? { kind: 'erase', gone: new Set(), at: place(e) }
        : {
            kind: 'line',
            line: {
              tool: lastTool,
              color: inkColors[lastTool],
              width: inkStyle.widths[lastTool][widths[lastTool]] * perPixel(),
              points: [],
            },
          };
    extend(e.nativeEvent);
    draw();
  }

  function onMove(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (pointer.current !== e.pointerId) return;
    const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const p of all.length > 0 ? all : [e.nativeEvent]) extend(p);
    draw();
  }

  function onUp(e: ReactPointerEvent<HTMLCanvasElement>): void {
    if (pointer.current !== e.pointerId) return;
    const done = action.current;
    action.current = null;
    pointer.current = null;
    if (e.type === 'pointercancel') return draw();
    if (done?.kind === 'line') save({ strokes: [...strokes, done.line] });
    if (done?.kind === 'erase' && done.gone.size > 0)
      save({ strokes: strokes.filter((line) => !done.gone.has(line)) });
    draw();
  }

  const drawn = boundsOfAll(strokes);
  const lowest = Math.max(MIN_HEIGHT, drawn ? drawn.y + drawn.h : 0);
  return (
    <NodeViewWrapper
      className="ds-drawing"
      contentEditable={false}
      data-fingers={open && !hasPen ? '' : undefined}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={en.notebook.blocks.drawing}
        style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}` }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      />
      <div className="ds-drawing__bar">
        {open ? (
          <>
            <IconButton
              icon={<ChevronsUp size={16} />}
              label={t.shorter}
              disabled={height - STEP < lowest}
              onClick={() => save({ height: height - STEP })}
            />
            <IconButton
              icon={<ChevronsDown size={16} />}
              label={t.taller}
              disabled={height >= MAX_HEIGHT}
              onClick={() => save({ height: height + STEP })}
            />
            <IconButton icon={<Trash2 size={16} />} label={t.removeDrawing} onClick={deleteNode} />
          </>
        ) : (
          <IconButton icon={<PenLine size={16} />} label={t.draw} onClick={() => setOpen(true)} />
        )}
      </div>
      {open && (
        <InkTools
          tools={[...TOOLS]}
          tool={erasing ? 'eraser' : lastTool}
          drawing={lastTool}
          color={inkColors[lastTool]}
          width={widths[lastTool]}
          onTool={(tool) => {
            setErasing(tool === 'eraser');
            if (tool === 'pen' || tool === 'highlighter')
              useInkUiStore.setState({ lastTool: tool });
          }}
          onColor={(color) => {
            setErasing(false);
            setColor(color);
          }}
          onWidth={setWidth}
          onUndo={() => editor.commands.undo()}
          onDone={() => setOpen(false)}
        />
      )}
    </NodeViewWrapper>
  );
}
