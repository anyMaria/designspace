import { useEffect, useRef } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { drawInk, type InkLine } from '@/lib/ink';
import { DRAWING_WIDTH } from '@/lib/tiptap/pageNodes';
import { en } from '@/i18n/en';
import { useErasing } from './pageInk';

/** What was written by hand on a page, between the text. It is as wide as the page on every device,
 * so its lines are kept in units of `DRAWING_WIDTH`. `pageInk` does the writing. */
export function DrawingView({ node }: ReactNodeViewProps) {
  const strokes = node.attrs.strokes as InkLine[];
  const height = node.attrs.height as number;
  const shown = useErasing((s) => s.shown.get(strokes)) ?? strokes;
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    function draw(): void {
      const ctx = el!.getContext('2d');
      if (!ctx) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const [w, h] = [Math.round(el!.clientWidth * dpr), Math.round(el!.clientHeight * dpr)];
      if (el!.width !== w || el!.height !== h) Object.assign(el!, { width: w, height: h });
      const scale = w / DRAWING_WIDTH;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      drawInk(ctx, shown);
    }
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(el);
    return () => resize.disconnect();
  }, [shown, height]);

  return (
    <NodeViewWrapper className="ds-drawing" contentEditable={false}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={en.notebook.blocks.drawing}
        style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}` }}
      />
    </NodeViewWrapper>
  );
}
