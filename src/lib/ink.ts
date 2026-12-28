import { getStroke } from 'perfect-freehand';
import { inkStyle } from '@/design/tokens';
import type { InkStroke } from '@/state/types';
import { rectsIntersect, unionRects, type Rect } from './geometry';

/** Lines drawn with a Pencil, a finger or the mouse (docs/PATCH_4_PLAN.md, part 4): how they look,
 * and which ones the eraser and the lasso touch. A line's points are x, y, pressure, x, y,
 * pressure… */

export type InkLine = Pick<InkStroke, 'tool' | 'color' | 'width' | 'points'>;
export interface Point {
  x: number;
  y: number;
}

/** The pressure of a finger or a mouse, which have none. */
export const NO_PRESSURE = 0.5;

interface Shape {
  path: Path2D;
  bounds: Rect;
}
/** By the array of points: moving or recolouring makes a new line, and most lines never change. */
const shapes = new WeakMap<number[], Map<string, Shape>>();

export function boundsOf(line: InkLine): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < line.points.length; i += 3) {
    x0 = Math.min(x0, line.points[i]);
    x1 = Math.max(x1, line.points[i]);
    y0 = Math.min(y0, line.points[i + 1]);
    y1 = Math.max(y1, line.points[i + 1]);
  }
  const half = line.width;
  return { x: x0 - half, y: y0 - half, w: x1 - x0 + 2 * half, h: y1 - y0 + 2 * half };
}

export function boundsOfAll(lines: Iterable<InkLine>): Rect | null {
  return unionRects([...lines].map(boundsOf));
}

/** The outline of a line, thicker where it was pressed harder. */
function outline(line: InkLine, finished: boolean): Path2D {
  const input: [number, number, number][] = [];
  let hasPressure = false;
  for (let i = 0; i < line.points.length; i += 3) {
    const pressure = line.points[i + 2];
    if (pressure !== NO_PRESSURE) hasPressure = true;
    input.push([line.points[i], line.points[i + 1], pressure]);
  }
  const pen = line.tool === 'pen';
  const points = getStroke(input, {
    size: line.width,
    thinning: pen ? 0.6 : 0,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure: pen && !hasPressure,
    last: finished,
  });
  const path = new Path2D();
  if (points.length < 2) return path;
  // Through the middles between the points, so the edge is round.
  const [first] = points;
  path.moveTo(first[0], first[1]);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[(i + 1) % points.length];
    path.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  path.closePath();
  return path;
}

function shapeOf(line: InkLine): Shape {
  const key = `${line.tool}${line.width}`;
  let byLook = shapes.get(line.points);
  if (!byLook) shapes.set(line.points, (byLook = new Map<string, Shape>()));
  let shape = byLook.get(key);
  if (!shape) byLook.set(key, (shape = { path: outline(line, true), bounds: boundsOf(line) }));
  return shape;
}

/** Draws in board units: the caller has set the transform. `view` skips what is not in sight. */
export function drawInk(
  ctx: CanvasRenderingContext2D,
  lines: Iterable<InkLine>,
  view?: Rect,
  alphaOf: (line: InkLine) => number = () => 1,
): void {
  for (const line of lines) {
    const { path, bounds } = shapeOf(line);
    if (view && !rectsIntersect(bounds, view)) continue;
    fill(ctx, line, path, alphaOf(line));
  }
}

/** The line that is being drawn: it changes with every point, so nothing is kept. */
export function drawGrowingLine(ctx: CanvasRenderingContext2D, line: InkLine): void {
  fill(ctx, line, outline(line, false), 1);
}

function fill(ctx: CanvasRenderingContext2D, line: InkLine, path: Path2D, alpha: number): void {
  ctx.globalAlpha = alpha * (line.tool === 'highlighter' ? inkStyle.highlighterAlpha : 1);
  ctx.fillStyle = line.color;
  ctx.fill(path);
  ctx.globalAlpha = 1;
}

/** Adds a point, unless it is so near the last one that nobody would see it. */
export function addPoint(points: number[], at: Point, pressure: number, nearest: number): void {
  const n = points.length;
  if (n > 0 && Math.hypot(at.x - points[n - 3], at.y - points[n - 2]) < nearest) return;
  points.push(round(at.x), round(at.y), Math.round(pressure * 100) / 100);
}
const round = (n: number): number => Math.round(n * 10) / 10;

/** Whether the eraser, a round one, touches the line. */
export function touches(line: InkLine, at: Point, radius: number): boolean {
  const reach = radius + line.width / 2;
  const { points } = line;
  if (points.length === 3) return Math.hypot(at.x - points[0], at.y - points[1]) <= reach;
  for (let i = 3; i < points.length; i += 3)
    if (toSegment(at, points[i - 3], points[i - 2], points[i], points[i + 1]) <= reach) return true;
  return false;
}
function toSegment(p: Point, ax: number, ay: number, bx: number, by: number): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / length));
  return Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy);
}

/** What is left of a line after a round eraser of `radius` went over it: the same line when it was
 * not touched, and nothing when it was all rubbed out. */
export function rubOut(points: number[], width: number, at: Point, radius: number): number[][] {
  // The end of a line is round, so what stays begins half its width further away.
  const reach = radius + width / 2;
  const n = points.length;
  const outside = (i: number): boolean =>
    Math.hypot(points[i] - at.x, points[i + 1] - at.y) > reach;
  if (n === 3) return outside(0) ? [points] : [];
  const pieces: number[][] = [];
  let piece: number[] = outside(0) ? points.slice(0, 3) : [];
  let whole = piece.length > 0;
  const close = (): void => {
    if (lengthOf(piece) > width / 4) pieces.push(piece);
    piece = [];
    whole = false;
  };
  for (let i = 3; i < n; i += 3) {
    const cut = crossing(points, i, at, reach);
    if (cut) {
      const between = (t: number): number[] =>
        [0, 1, 2].map((k) => {
          const value = points[i - 3 + k] + (points[i + k] - points[i - 3 + k]) * t;
          return k === 2 ? Math.round(value * 100) / 100 : round(value);
        });
      if (cut[0] > 0) piece.push(...between(cut[0]));
      close();
      if (cut[1] < 1) piece.push(...between(cut[1]));
    }
    if (outside(i)) piece.push(points[i], points[i + 1], points[i + 2]);
  }
  if (whole) return [points];
  close();
  return pieces;
}
function lengthOf(points: number[]): number {
  let length = 0;
  for (let i = 3; i < points.length; i += 3)
    length += Math.hypot(points[i] - points[i - 3], points[i + 1] - points[i - 2]);
  return length;
}
/** The part of the way to point `i` that is inside the circle, from 0 to 1. */
function crossing(points: number[], i: number, at: Point, r: number): [number, number] | null {
  const [ax, ay] = [points[i - 3] - at.x, points[i - 2] - at.y];
  const [dx, dy] = [points[i] - at.x - ax, points[i + 1] - at.y - ay];
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  const b = ax * dx + ay * dy;
  const root = b * b - a * (ax * ax + ay * ay - r * r);
  if (root <= 0) return null;
  const [from, to] = [(-b - Math.sqrt(root)) / a, (-b + Math.sqrt(root)) / a];
  return to <= 0 || from >= 1 ? null : [Math.max(0, from), Math.min(1, to)];
}

/** Whether most of a line is inside a loop drawn around it. */
export function isInside(line: InkLine, loop: Point[]): boolean {
  let inside = 0;
  for (let i = 0; i < line.points.length; i += 3)
    if (inPolygon(line.points[i], line.points[i + 1], loop)) inside++;
  return inside * 3 * 2 > line.points.length;
}
function inPolygon(x: number, y: number, loop: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i], loop[j]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Moves lines, and makes them larger or smaller from `origin`. */
export function transformLine<T extends InkLine>(
  line: T,
  move: Point,
  scale = 1,
  origin: Point = { x: 0, y: 0 },
): T {
  const points = line.points.map((value, i) => {
    if (i % 3 === 2) return value;
    const [o, m] = i % 3 === 0 ? [origin.x, move.x] : [origin.y, move.y];
    return round(o + (value - o) * scale + m);
  });
  return { ...line, points, width: Math.round(line.width * scale * 100) / 100 };
}
