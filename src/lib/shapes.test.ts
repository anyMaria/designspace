import { describe, expect, it } from 'vitest';
import type { Point } from './ink';
import { recognizeShape, shapePoints, stretchShape } from './shapes';

/** A hand that is never quite on the line, the same way each time. */
function drawn(corners: [number, number][], wobble = 3, seed = 1): Point[] {
  const out: Point[] = [];
  let n = seed * 1000;
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    const parts = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6);
    for (let k = 0; k <= parts; k++) {
      n++;
      out.push({
        x: a[0] + ((b[0] - a[0]) * k) / parts + wobble * Math.sin(n / 5),
        y: a[1] + ((b[1] - a[1]) * k) / parts + wobble * Math.cos(n / 7),
      });
    }
  }
  return out;
}
const round = (rx: number, ry: number, turnBy = 0, end = 2 * Math.PI): [number, number][] =>
  Array.from({ length: 60 }, (_, i) => {
    const t = (i / 59) * end;
    const [u, v] = [rx * Math.cos(t), ry * Math.sin(t)];
    const [c, s] = [Math.cos(turnBy), Math.sin(turnBy)];
    return [300 + u * c - v * s, 300 + u * s + v * c];
  });
const tip = (i: number, r = 100): [number, number] => [
  300 + r * Math.sin((i * 72 * Math.PI) / 180),
  300 - r * Math.cos((i * 72 * Math.PI) / 180),
];
const kind = (corners: [number, number][], wobble?: number) =>
  [1, 2, 3, 4, 5, 6].map((seed) => recognizeShape(drawn(corners, wobble, seed))?.kind ?? null);
const all = (k: string | null) => Array(6).fill(k) as (string | null)[];

describe('shapes drawn by hand', () => {
  it('knows lines, and makes almost level ones level', () => {
    expect(kind([[0, 0], [200, 90]])).toEqual(all('line')); // prettier-ignore
    const level = recognizeShape(drawn([[0, 0], [200, 9]], 0)); // prettier-ignore
    expect(level?.path[1].y).toBeCloseTo(0);
  });

  it('knows circles and ovals', () => {
    expect(kind(round(100, 100))).toEqual(all('ellipse'));
    expect(kind(round(140, 70, 0.5))).toEqual(all('ellipse'));
    expect(kind(round(100, 96, 0, 6.1))).toEqual(all('ellipse'));
    const circle = recognizeShape(drawn(round(100, 93)))!;
    const radii = circle.path.map((p) => Math.hypot(p.x - 300, p.y - 300));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(8);
  });

  it('knows squares and rectangles, wherever they were started', () => {
    expect(kind([[0, 0], [200, 4], [204, 120], [2, 118], [0, 0]])).toEqual(all('rectangle')); // prettier-ignore
    expect(kind([[100, 0], [200, 0], [200, 195], [0, 200], [0, 0], [90, 2]])).toEqual(all('rectangle')); // prettier-ignore
    const square = recognizeShape(drawn([[0, 0], [200, 6], [196, 210], [-4, 200], [0, 0]]))!; // prettier-ignore
    const [a, b, c] = square.path;
    expect(a.y).toBeCloseTo(b.y);
    expect(b.x - a.x).toBeCloseTo(c.y - b.y);
  });

  it('knows triangles', () => {
    expect(kind([[100, 0], [200, 170], [0, 175], [100, 0]])).toEqual(all('triangle')); // prettier-ignore
    expect(kind([[0, 0], [220, 120], [20, 180], [6, 4]])).toEqual(all('triangle')); // prettier-ignore
  });

  it('knows stars, in one go or along the edge', () => {
    expect(kind([0, 2, 4, 1, 3, 0].map((i) => tip(i)))).toEqual(all('star'));
    const edge = Array.from({ length: 11 }, (_, i) => tip(i / 2, i % 2 ? 45 : 100));
    expect(kind(edge)).toEqual(all('star'));
    expect(recognizeShape(drawn(edge))?.path[0].x).toBeCloseTo(300, -1);
  });

  it('knows arrows', () => {
    expect(kind([[0, 0], [200, 0], [165, -30], [200, 0], [165, 30]], 1.5)).toEqual(all('arrow')); // prettier-ignore
  });

  it('leaves handwriting and curves alone', () => {
    expect(kind([[0, 0], [30, 60], [60, 0], [90, 60], [120, 0]])).toEqual(all(null)); // prettier-ignore
    expect(kind(round(100, 100, 0, 3.4))).toEqual(all(null));
    expect(recognizeShape([{ x: 1, y: 1 }])).toBeNull();
  });

  it('grows while the pen is still down', () => {
    const square = recognizeShape(drawn([[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], 0))!; // prettier-ignore
    const larger = stretchShape(square, { x: 0, y: 0 }, { x: -50, y: -50 });
    expect(larger.path[0].x).toBeCloseTo(-50, -1);
    expect(larger.path[2].x).toBeCloseTo(150, -1);
    const points = shapePoints(larger, 10);
    expect(points.slice(0, 2)).toEqual(points.slice(-3, -1));
  });
});
