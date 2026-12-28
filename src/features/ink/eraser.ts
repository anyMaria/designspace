import { inkStyle } from '@/design/tokens';
import { rubOut, touches, type InkLine, type Point } from '@/lib/ink';
import { useInkUiStore } from '@/state/inkUiStore';

/** One movement of the eraser, on a board or a page: nothing is saved before it ends. */
export interface Eraser {
  at: Point;
  radius: number;
  /** What is left of the lines it touched. */
  left: Map<InkLine, InkLine[]>;
  /** Goes to `to`, and says whether any of the lines changed. */
  rub: (lines: Iterable<InkLine>, to: Point) => boolean;
}

/** `px` is the size of one pixel of the screen, in the units of the lines. */
export function eraserRadius(px: number): number {
  return (inkStyle.widths.eraser[useInkUiStore.getState().widths.eraser] / 2) * px;
}

export function createEraser(at: Point, px: number): Eraser {
  const { eraserMode } = useInkUiStore.getState();
  const radius = eraserRadius(px);

  function rubLine(line: InkLine, spot: Point): InkLine[] {
    if (!touches(line, spot, radius)) return [line];
    if (eraserMode === 'line') return [];
    const pieces = rubOut(line.points, line.width, spot, radius);
    return pieces[0] === line.points ? [line] : pieces.map((points) => ({ ...line, points }));
  }
  const eraser: Eraser = {
    at,
    radius,
    left: new Map(),
    rub: (lines, to) => {
      // A fast hand is far from where it was: everything on its way is rubbed out too.
      const from = eraser.at;
      const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / radius));
      eraser.at = to;
      let changed = false;
      for (const line of lines) {
        const before = eraser.left.get(line) ?? [line];
        let now = before;
        for (let i = 1; i <= steps && now.length > 0; i++) {
          const spot = {
            x: from.x + ((to.x - from.x) * i) / steps,
            y: from.y + ((to.y - from.y) * i) / steps,
          };
          const next = now.flatMap((piece) => rubLine(piece, spot));
          if (next.length !== now.length || next.some((piece, k) => piece !== now[k])) now = next;
        }
        if (now === before) continue;
        eraser.left.set(line, now);
        changed = true;
      }
      return changed;
    },
  };
  return eraser;
}
