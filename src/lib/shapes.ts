import type { Point } from './ink';

/** Turns a line that was drawn by hand into the shape it was meant to be: hold still at the end of
 * it (docs/PATCH_4_PLAN.md, part 5). Everything here is in the units the line was drawn in. */

export type ShapeKind =
  'line' | 'arrow' | 'ellipse' | 'triangle' | 'rectangle' | 'polygon' | 'star';

export interface Shape {
  kind: ShapeKind;
  /** The corners, or points close enough together to be round. */
  path: Point[];
  closed: boolean;
}

/** All the same, so the shape is as thick everywhere, and not `NO_PRESSURE`, for which a line gets
 * thinner where it was drawn faster. */
const SHAPE_PRESSURE = 0.6;
const SAMPLES = 96;
const DEGREE = Math.PI / 180;
/** A shape that is this close to straight, or to a square or a circle, was meant to be. */
const STRAIGHTEN = 8 * DEGREE;
const EQUAL = 1.15;

const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
const middle = (list: Point[]): Point => ({
  x: mean(list.map((p) => p.x)),
  y: mean(list.map((p) => p.y)),
});
const onCircle = (c: Point, r: number, angle: number): Point => ({
  x: c.x + r * Math.cos(angle),
  y: c.y + r * Math.sin(angle),
});

/** Points at equal distances along the line. */
function resample(points: Point[], count: number): Point[] {
  const total = lengthOf(points);
  const step = total / (count - 1);
  const out = [points[0]];
  let next = step;
  let done = 0;
  for (let i = 1; i < points.length; i++) {
    const length = distance(points[i - 1], points[i]);
    while (length > 0 && next <= done + length && out.length < count - 1) {
      const t = (next - done) / length;
      out.push({
        x: points[i - 1].x + (points[i].x - points[i - 1].x) * t,
        y: points[i - 1].y + (points[i].y - points[i - 1].y) * t,
      });
      next += step;
    }
    done += length;
  }
  out.push(points[points.length - 1]);
  return out;
}
function lengthOf(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i]);
  return total;
}

/** Leaves out every point that is nearer than `tolerance` to the line without it. */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  const length = distance(a, b);
  let far = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const off =
      length === 0
        ? distance(p, a)
        : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / length;
    if (off > far) [far, at] = [off, i];
  }
  if (far <= tolerance) return [a, b];
  return [
    ...simplify(points.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(at), tolerance),
  ];
}

/** How far the direction turns at `b`, from -π to π. */
function turn(a: Point, b: Point, c: Point): number {
  const [u, v] = [minus(b, a), minus(c, b)];
  return Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
}
function turns(corners: Point[]): number[] {
  const n = corners.length;
  return corners.map((p, i) => turn(corners[(i + n - 1) % n], p, corners[(i + 1) % n]));
}

/** The corners of a closed line. It may have been started in the middle of a side. */
function cornersOf(points: Point[], size: number): Point[] {
  const [start] = points;
  let far = 0;
  points.forEach((p, i) => {
    if (distance(p, start) > distance(points[far], start)) far = i;
  });
  const tolerance = size * 0.055;
  let corners = [
    ...simplify(points.slice(0, far + 1), tolerance).slice(0, -1),
    ...simplify([...points.slice(far), start], tolerance).slice(0, -1),
  ];
  // Two corners in one place, such as where the end went past the start.
  corners = corners.filter((p, i) => i === 0 || distance(p, corners[i - 1]) > size * 0.12);
  if (corners.length > 3 && distance(corners[0], corners[corners.length - 1]) <= size * 0.12)
    corners.pop();
  for (;;) {
    const flat = turns(corners).findIndex((t) => Math.abs(t) < 28 * DEGREE);
    if (flat < 0 || corners.length <= 3) return corners;
    corners.splice(flat, 1);
  }
}

/** The ellipse with the same area, middle and direction, and how far the line is from it. */
function ellipseOf(points: Point[]): { path: Point[]; off: number } | null {
  let [area, cx, cy, xx, yy, xy] = [0, 0, 0, 0, 0, 0];
  const o = middle(points);
  points.forEach((raw, i) => {
    const [a, b] = [minus(raw, o), minus(points[(i + 1) % points.length], o)];
    const cross = a.x * b.y - b.x * a.y;
    area += cross / 2;
    cx += ((a.x + b.x) * cross) / 6;
    cy += ((a.y + b.y) * cross) / 6;
    xx += ((a.x * a.x + a.x * b.x + b.x * b.x) * cross) / 12;
    yy += ((a.y * a.y + a.y * b.y + b.y * b.y) * cross) / 12;
    xy += ((a.x * b.y + 2 * a.x * a.y + 2 * b.x * b.y + b.x * a.y) * cross) / 24;
  });
  if (area === 0) return null;
  [cx, cy] = [cx / area, cy / area];
  [xx, yy, xy] = [xx / area - cx * cx, yy / area - cy * cy, xy / area - cx * cy];
  const spread = Math.hypot((xx - yy) / 2, xy);
  let rx = 2 * Math.sqrt(Math.max(0, (xx + yy) / 2 + spread));
  let ry = 2 * Math.sqrt(Math.max(0, (xx + yy) / 2 - spread));
  if (!(ry > 0)) return null;
  let angle = Math.atan2(2 * xy, xx - yy) / 2;
  const c = { x: o.x + cx, y: o.y + cy };
  const radii = points.map((p) => {
    const d = minus(p, c);
    const u = d.x * Math.cos(angle) + d.y * Math.sin(angle);
    const v = d.y * Math.cos(angle) - d.x * Math.sin(angle);
    return Math.hypot(u / rx, v / ry);
  });
  const average = mean(radii);
  const off = Math.sqrt(mean(radii.map((r) => (r - average) ** 2)));
  if (rx / ry < EQUAL) rx = ry = Math.sqrt(rx * ry);
  angle = straight(angle, 90);
  const path = Array.from({ length: 72 }, (_, i) => {
    const t = (i / 72) * 2 * Math.PI;
    const [u, v] = [rx * Math.cos(t), ry * Math.sin(t)];
    return {
      x: c.x + u * Math.cos(angle) - v * Math.sin(angle),
      y: c.y + u * Math.sin(angle) + v * Math.cos(angle),
    };
  });
  return { path, off };
}

/** The angle, or the nearest multiple of `every` degrees when it is almost that. */
function straight(angle: number, every: number): number {
  const step = every * DEGREE;
  const nearest = Math.round(angle / step) * step;
  return Math.abs(angle - nearest) < STRAIGHTEN ? nearest : angle;
}

/** The angle of a figure that looks the same `n` times in one turn. */
function direction(angles: number[], n: number): number {
  const x = mean(angles.map((a) => Math.cos(a * n)));
  const y = mean(angles.map((a) => Math.sin(a * n)));
  return Math.atan2(y, x) / n;
}

function rectangle(corners: Point[]): Shape {
  const sides = corners.map((p, i) => minus(corners[(i + 1) % 4], p));
  const angle = straight(
    direction(
      sides.map((s) => Math.atan2(s.y, s.x)),
      4,
    ),
    45,
  );
  const lengths = sides.map((s) => Math.hypot(s.x, s.y));
  // Which pair of sides goes along the angle.
  const along = Math.abs(Math.cos(Math.atan2(sides[0].y, sides[0].x) - angle)) > 0.7 ? 0 : 1;
  let w = (lengths[along] + lengths[along + 2]) / 2;
  let h = (lengths[1 - along] + lengths[3 - along]) / 2;
  if (Math.max(w, h) / Math.min(w, h) < EQUAL) w = h = (w + h) / 2;
  const c = middle(corners);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const path = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([i, j]) => ({
    x: c.x + (i * w * cos) / 2 - (j * h * sin) / 2,
    y: c.y + (i * w * sin) / 2 + (j * h * cos) / 2,
  }));
  return { kind: 'rectangle', path, closed: true };
}

function triangle(corners: Point[]): Shape {
  const path = corners.map((p) => ({ ...p }));
  for (let i = 0; i < 3; i++) {
    const [a, b, tip] = [path[i], path[(i + 1) % 3], path[(i + 2) % 3]];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (Math.abs(Math.sin(angle)) >= Math.sin(STRAIGHTEN)) continue;
    a.y = b.y = (a.y + b.y) / 2;
    const [left, right] = [distance(a, tip), distance(b, tip)];
    if (Math.max(left, right) / Math.min(left, right) < EQUAL) tip.x = (a.x + b.x) / 2;
    break;
  }
  return { kind: 'triangle', path, closed: true };
}

function star(tips: Point[]): Shape {
  const c = middle(tips);
  const r = mean(tips.map((p) => distance(p, c)));
  const up = -Math.PI / 2;
  const angle = straight(
    direction(
      tips.map((p) => Math.atan2(p.y - c.y, p.x - c.x) - up),
      5,
    ),
    72,
  );
  const path = Array.from({ length: 10 }, (_, i) =>
    onCircle(c, i % 2 === 0 ? r : r * 0.42, up + angle + i * 36 * DEGREE),
  );
  return { kind: 'star', path, closed: true };
}

function open(points: Point[], length: number): Shape | null {
  const [a, b] = [points[0], points[points.length - 1]];
  const path = simplify(points, length * 0.05);
  if (path.length === 2 && distance(a, b) > length * 0.85) {
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const snapped = straight(angle, 45);
    // Only straight up or across: a line that is almost at 45° may well be meant as it is.
    const end =
      snapped !== angle && Math.abs(Math.sin(2 * snapped)) < 0.01
        ? onCircle(a, distance(a, b), snapped)
        : b;
    return { kind: 'line', path: [a, end], closed: false };
  }
  // An arrow in one go: the line, and then its point.
  if (path.length === 4 || path.length === 5) {
    const [from, tip, ...head] = path;
    const shaft = distance(from, tip);
    const reach = Math.max(...head.map((p) => distance(p, tip)));
    if (
      reach < shaft * 0.5 &&
      head.every((p, i) => distance(p, head[i - 1] ?? tip) < shaft * 0.7)
    ) {
      const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
      const wing = (side: number) => onCircle(tip, reach, angle + Math.PI + side * 32 * DEGREE);
      return { kind: 'arrow', path: [from, tip, wing(1), tip, wing(-1)], closed: false };
    }
  }
  return null;
}

/** The shape that `drawn` looks like, or null when it looks like none. */
export function recognizeShape(drawn: Point[]): Shape | null {
  if (drawn.length < 2) return null;
  const length = lengthOf(drawn);
  if (length === 0) return null;
  const points = resample(drawn, SAMPLES);
  if (distance(points[0], points[SAMPLES - 1]) > length * 0.2) return open(points, length);

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const corners = cornersOf(points, size);
  const bends = turns(corners);
  const n = corners.length;

  // A star without lifting the pen goes around twice, and one that follows its edge turns back
  // between its points.
  const around = Math.abs(bends.reduce((a, b) => a + b, 0)) / (2 * Math.PI);
  if (n === 5 && around > 1.5) return star(corners);
  const sign = Math.sign(bends.reduce((a, b) => a + b, 0));
  const tips = corners.filter((_, i) => bends[i] * sign > 0);
  if (tips.length === 5 && n >= 9 && n <= 11) return star(tips);

  const round = ellipseOf(points);
  if (round && round.off < 0.07) return { kind: 'ellipse', path: round.path, closed: true };
  if (tips.length === n) {
    if (n === 3) return triangle(corners);
    if (n === 4)
      return bends.every((b) => Math.abs(Math.abs(b) - Math.PI / 2) < 25 * DEGREE)
        ? rectangle(corners)
        : { kind: 'polygon', path: corners, closed: true };
    if (n <= 6 && bends.every((b) => Math.abs(b) > 40 * DEGREE))
      return { kind: 'polygon', path: corners, closed: true };
  }
  return round && round.off < 0.11 ? { kind: 'ellipse', path: round.path, closed: true } : null;
}

/** While the pen is still down, moving it makes the shape larger or smaller, and a line follows. */
export function stretchShape(shape: Shape, from: Point, to: Point): Shape {
  const [start] = shape.path;
  if (shape.kind === 'line') return { ...shape, path: [start, to] };
  const c = shape.kind === 'arrow' ? start : middle(shape.path);
  const before = distance(from, c);
  const scale = before === 0 ? 1 : Math.max(0.1, distance(to, c) / before);
  const angle =
    shape.kind === 'arrow'
      ? Math.atan2(to.y - c.y, to.x - c.x) - Math.atan2(from.y - c.y, from.x - c.x)
      : 0;
  const [cos, sin] = [scale * Math.cos(angle), scale * Math.sin(angle)];
  return {
    ...shape,
    path: shape.path.map((p) => ({
      x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin,
      y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos,
    })),
  };
}

/** The points of a line (`InkLine.points`) along the shape, `step` apart. */
export function shapePoints({ path, closed }: Shape, step: number): number[] {
  let corners = path;
  if (closed) {
    // From the middle of a side, where the two ends meet without a mark.
    const last = path[path.length - 1];
    const begin = { x: (last.x + path[0].x) / 2, y: (last.y + path[0].y) / 2 };
    corners = [begin, ...path, begin];
  }
  const out: number[] = [];
  const add = (x: number, y: number): void =>
    void out.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10, SHAPE_PRESSURE);
  add(corners[0].x, corners[0].y);
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    const parts = Math.max(1, Math.round(distance(a, b) / step));
    for (let k = 1; k <= parts; k++)
      add(a.x + ((b.x - a.x) * k) / parts, a.y + ((b.y - a.y) * k) / parts);
  }
  return out;
}

export function pointsOf(points: number[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i += 3) out.push({ x: points[i], y: points[i + 1] });
  return out;
}
