import type { Graphics } from 'pixi.js';
import { linkFrame as F } from '@/design/tokens';

/** A dashed line around a card: it is still a link, not the video or pictures themselves. */
export function drawLinkFrame(g: Graphics, { w, h }: { w: number; h: number }): void {
  const [x0, y0, x1, y1] = [-F.gap, -F.gap, w + F.gap, h + F.gap];
  g.clear();
  const side = (ax: number, ay: number, bx: number, by: number): void => {
    const length = Math.hypot(bx - ax, by - ay);
    // Whole dashes, so that every side begins and ends with one.
    const count = Math.max(1, Math.round((length + F.dash) / (2 * F.dash)));
    const step = length / (2 * count - 1);
    const [dx, dy] = [(bx - ax) / length, (by - ay) / length];
    for (let i = 0; i < count; i++) {
      const from = 2 * i * step;
      g.moveTo(ax + dx * from, ay + dy * from).lineTo(
        ax + dx * (from + step),
        ay + dy * (from + step),
      );
    }
  };
  side(x0, y0, x1, y0);
  side(x1, y0, x1, y1);
  side(x1, y1, x0, y1);
  side(x0, y1, x0, y0);
  g.stroke({ width: F.width, color: F.color, cap: 'round' });
}
