import type { Page } from '@playwright/test';

type At = [x: number, y: number];

/** How much is written: the share of the canvas that isn't see-through, in thousandths. */
export const inkOn = (page: Page, canvas = 'canvas[data-ink="written"]'): Promise<number> =>
  page
    .locator(canvas)
    .last()
    .evaluate((el: HTMLCanvasElement) => {
      const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
      let filled = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) filled++;
      return (filled * 4000) / data.length;
    });

/** Real pen, mouse and finger events, with pressure. */
export async function pointers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = async (type: string, [x, y]: At, pen: boolean, force: number) =>
    cdp.send('Input.dispatchMouseEvent', {
      type: type as 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType: pen ? 'pen' : 'mouse',
      force,
    });
  const between = (a: At, b: At, i: number): At => [
    a[0] + ((b[0] - a[0]) * i) / 8,
    a[1] + ((b[1] - a[1]) * i) / 8,
  ];
  const line = async (a: At, b: At, pen: boolean) => {
    await send('mousePressed', a, pen, 0.3);
    for (let i = 1; i <= 8; i++) await send('mouseMoved', between(a, b, i), pen, 0.3 + i * 0.05);
    await send('mouseReleased', b, pen, 0);
  };
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: At[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  return {
    /** Draws through these points and keeps still at the end before letting go. */
    penAndHold: async (points: At[]) => {
      await send('mousePressed', points[0], true, 0.4);
      for (let p = 1; p < points.length; p++)
        for (let i = 1; i <= 8; i++)
          await send('mouseMoved', between(points[p - 1], points[p], i), true, 0.4);
      await page.waitForTimeout(800);
      await send('mouseReleased', points[points.length - 1], true, 0);
    },
    pen: (a: At, b: At) => line(a, b, true),
    mouse: (a: At, b: At) => line(a, b, false),
    finger: async (a: At, b: At) => {
      await touch('touchStart', [a]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', [between(a, b, i)]);
      await touch('touchEnd', []);
    },
    pinch: async (middle: At, from: number, to: number) => {
      const at = (d: number): At[] => [
        [middle[0] - d, middle[1]],
        [middle[0] + d, middle[1]],
      ];
      await touch('touchStart', [at(from)[0]]);
      await touch('touchMove', [[at(from)[0][0] + 3, middle[1]]]);
      await touch('touchStart', at(from));
      for (let i = 1; i <= 8; i++) await touch('touchMove', at(from + ((to - from) * i) / 8));
      await touch('touchEnd', []);
    },
  };
}
