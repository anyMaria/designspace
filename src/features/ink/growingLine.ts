import { inkStyle } from '@/design/tokens';
import { addPoint, type InkLine, type Point } from '@/lib/ink';
import { pointsOf, recognizeShape, shapePoints, stretchShape, type Shape } from '@/lib/shapes';
import { useInkUiStore } from '@/state/inkUiStore';

/** The line that is being drawn, on a board or a page. Holding still at the end of it makes it the
 * shape it looks like (Patch 4 · 5); moving on then makes that shape larger or smaller. */
export interface GrowingLine {
  line: InkLine;
  add: (at: Point, pressure: number) => void;
  /** The pen is up, or the line is given up. */
  stop: () => void;
}

/** `px` is the size of one pixel of the screen, in the units of the line. */
export function startLine(px: number, onShape: () => void): GrowingLine {
  const { lastTool: tool, colors, widths } = useInkUiStore.getState();
  const line: InkLine = {
    tool,
    color: colors[tool],
    width: inkStyle.widths[tool][widths[tool]] * px,
    points: [],
  };
  let shape: Shape | null = null;
  /** Where the hand is still, and where it was when the shape was made. */
  let rest: Point | null = null;
  let last: Point = { x: 0, y: 0 };
  let timer = 0;
  const stop = (): void => window.clearTimeout(timer);

  function hold(): void {
    const points = pointsOf(line.points);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (size < inkStyle.shapePx * px) return;
    shape = recognizeShape(points);
    if (!shape) return;
    rest = last;
    line.points = shapePoints(shape, inkStyle.nearestPx * 4 * px);
    onShape();
  }

  return {
    line,
    stop,
    add: (at, pressure) => {
      last = at;
      const isStill =
        rest !== null && Math.hypot(at.x - rest.x, at.y - rest.y) < inkStyle.holdPx * px;
      if (shape && rest) {
        if (!isStill)
          line.points = shapePoints(stretchShape(shape, rest, at), inkStyle.nearestPx * 4 * px);
        return;
      }
      addPoint(line.points, at, pressure, inkStyle.nearestPx * px);
      if (isStill) return;
      rest = at;
      stop();
      timer = window.setTimeout(hold, inkStyle.holdMs);
    },
  };
}
