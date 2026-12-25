import { describe, expect, it } from 'vitest';
import { addPoint, boundsOf, isInside, touches, transformLine, type InkLine } from './ink';

const line: InkLine = {
  tool: 'pen',
  color: '#ffffff',
  width: 4,
  points: [0, 0, 0.5, 100, 0, 0.5, 100, 50, 0.5],
};

describe('writing', () => {
  it('leaves out points nobody would see', () => {
    const points: number[] = [];
    addPoint(points, { x: 1.04, y: 2 }, 0.333, 2);
    addPoint(points, { x: 1.5, y: 2 }, 0.5, 2);
    addPoint(points, { x: 9, y: 2 }, 0.5, 2);
    expect(points).toEqual([1, 2, 0.33, 9, 2, 0.5]);
  });

  it('knows where a line is and what touches it', () => {
    expect(boundsOf(line)).toEqual({ x: -4, y: -4, w: 108, h: 58 });
    expect(touches(line, { x: 50, y: 5 }, 4)).toBe(true);
    expect(touches(line, { x: 50, y: 20 }, 4)).toBe(false);
    const dot = { ...line, points: [10, 10, 0.5] };
    expect(touches(dot, { x: 12, y: 10 }, 1)).toBe(true);
    expect(touches(dot, { x: 20, y: 10 }, 1)).toBe(false);
  });

  it('chooses what is mostly inside a loop', () => {
    const loop = (x1: number) => [
      { x: -10, y: -10 },
      { x: x1, y: -10 },
      { x: x1, y: 60 },
      { x: -10, y: 60 },
    ];
    expect(isInside(line, loop(110))).toBe(true);
    expect(isInside(line, loop(50))).toBe(false);
  });

  it('moves and scales, with the thickness, and keeps the pressure', () => {
    expect(transformLine(line, { x: 5, y: 1 }).points.slice(0, 3)).toEqual([5, 1, 0.5]);
    const large = transformLine(line, { x: 0, y: 0 }, 2, { x: 100, y: 0 });
    expect(large.points).toEqual([-100, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5]);
    expect(large.width).toBe(8);
  });
});
