import { test, expect } from '@playwright/test';
import { newBoard } from './helpers/boards';
import { inkOn, pointers } from './helpers/ink';

test.use({ hasTouch: true });

test('writing on a board: mouse, eraser, choosing, undo, and hiding it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await newBoard(page, 'Brainstorm');
  const { mouse } = await pointers(page);

  // Not writing: dragging leaves nothing.
  await mouse([400, 200], [700, 200]);
  expect(await inkOn(page)).toBe(0);

  await page.keyboard.press('w');
  const tools = page.getByRole('toolbar', { name: 'Writing tools' });
  await expect(tools).toBeVisible();
  await mouse([400, 200], [700, 200]);
  await expect.poll(() => inkOn(page)).toBeGreaterThan(0.5);
  const one = await inkOn(page);
  await tools.getByRole('button', { name: 'Highlighter' }).click();
  await mouse([400, 400], [700, 400]);
  await expect.poll(() => inkOn(page)).toBeGreaterThan(one * 2);
  const two = await inkOn(page);

  // One button hides everything, and brings it back.
  await page.getByRole('button', { name: 'Hide the writing' }).click();
  await expect.poll(() => inkOn(page)).toBe(0);
  await expect(tools).toBeHidden();
  await page.getByRole('button', { name: 'Show the writing' }).click();
  await expect.poll(() => inkOn(page)).toBeCloseTo(two, 1);

  // The eraser takes the whole line it touches; undo brings it back.
  await page.keyboard.press('w');
  await tools.getByRole('button', { name: 'Eraser' }).click();
  await mouse([550, 350], [550, 450]);
  await expect.poll(() => inkOn(page)).toBeCloseTo(one, 1);
  await tools.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => inkOn(page)).toBeCloseTo(two, 1);

  // A loop around the first line chooses it, and Delete removes it.
  await tools.getByRole('button', { name: 'Choose writing' }).click();
  await page.mouse.move(350, 150);
  await page.mouse.down();
  for (const [x, y] of [[750, 150], [750, 260], [350, 260], [350, 160]]) await page.mouse.move(x, y, { steps: 4 }); // prettier-ignore
  await page.mouse.up();
  await expect(tools.getByRole('button', { name: 'Delete the chosen writing' })).toBeVisible();
  await page.keyboard.press('Delete');
  await expect.poll(() => inkOn(page)).toBeCloseTo(two - one, 1);

  // Esc stops writing, and it is all there after the app starts again.
  await page.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('button', { name: 'Switch space' }).click();
  await page.getByRole('menuitem', { name: /Brainstorm/ }).click();
  await expect.poll(() => inkOn(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a Pencil writes at once on a board, and then fingers only move it', async ({ page }) => {
  await page.goto('/');
  await newBoard(page, 'Brainstorm');
  const { pen, finger, pinch } = await pointers(page);
  const tools = page.getByRole('toolbar', { name: 'Writing tools' });

  // Without a pen, one finger writes and two fingers zoom.
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await finger([400, 200], [700, 200]);
  await expect.poll(() => inkOn(page)).toBeGreaterThan(0.3);
  const small = await inkOn(page);
  await pinch([550, 200], 60, 120);
  await expect.poll(() => inkOn(page)).toBeGreaterThan(small * 1.5);
  const large = await inkOn(page);
  await page.keyboard.press('Escape');

  // The Pencil needs no button.
  await pen([400, 400], [700, 440]);
  await expect(tools).toBeVisible();
  await expect.poll(() => inkOn(page)).toBeGreaterThan(large * 1.1);
  const both = await inkOn(page);

  // From now on a finger moves the board.
  await page.waitForTimeout(600);
  await finger([600, 500], [500, 520]);
  await expect.poll(() => inkOn(page)).toBeCloseTo(both, 0);

  // Hidden: the Pencil is a pointer.
  await page.getByRole('button', { name: 'Hide the writing' }).click();
  await pen([400, 300], [700, 300]);
  await expect(tools).toBeHidden();
  await page.getByRole('button', { name: 'Show the writing' }).click();
  await expect.poll(() => inkOn(page)).toBeCloseTo(both, 0);
});

test('holding still at the end of a stroke makes a clean shape', async ({ page }) => {
  await page.goto('/');
  await newBoard(page, 'Brainstorm');
  const { penAndHold } = await pointers(page);
  // A square by a shaky hand that doesn't quite close.
  await penAndHold([[400, 250], [504, 246], [606, 254], [602, 350], [608, 452], [500, 446], [398, 455], [404, 350], [401, 262]]); // prettier-ignore
  await expect.poll(() => inkOn(page)).toBeGreaterThan(0.5);
  /** Which rows and columns have most of a side in them: a clean square has straight ones. */
  const straight = await page
    .locator('canvas[data-ink="written"]')
    .last()
    .evaluate((el: HTMLCanvasElement) => {
      const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
      let rows = 0;
      for (let y = 0; y < el.height; y++) {
        let filled = 0;
        for (let x = 0; x < el.width; x++) if (data[(y * el.width + x) * 4 + 3] > 0) filled++;
        if (filled > 180 * (el.width / el.clientWidth)) rows++;
      }
      return rows;
    });
  expect(straight).toBeGreaterThanOrEqual(2);
});

test('your own colour, and an eraser that only takes what it rubs over', async ({ page }) => {
  await page.goto('/');
  await newBoard(page, 'Brainstorm');
  const { mouse } = await pointers(page);
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  const tools = page.getByRole('toolbar', { name: 'Writing tools' });
  await tools.getByLabel('Choose your own colour').fill('#12ab9f');
  await expect(tools.getByRole('button', { name: 'My colour #12AB9F' })).toBeVisible();
  await mouse([400, 300], [700, 300]);
  /** Whether something is written near these places on the screen, from left to right. */
  const written = () =>
    page
      .locator('canvas[data-ink="written"]')
      .last()
      .evaluate((el: HTMLCanvasElement) => {
        const box = el.getBoundingClientRect();
        const scale = el.width / box.width;
        return [450, 550, 650].map((x) =>
          el
            .getContext('2d')!
            .getImageData((x - box.x) * scale, (290 - box.y) * scale, 1, 20 * scale)
            .data.some((v) => v > 0),
        );
      });
  await expect.poll(written).toEqual([true, true, true]);

  await tools.getByRole('button', { name: 'Eraser' }).click();
  await tools.getByRole('button', { name: 'Only what I rub' }).click();
  await mouse([550, 250], [550, 350]);
  await expect.poll(written).toEqual([true, false, true]);
  await tools.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(written).toEqual([true, true, true]);

  // The colour is still there after the app starts again.
  await page.waitForTimeout(1200);
  await page.reload();
  await page.getByRole('button', { name: 'Switch space' }).click();
  await page.getByRole('menuitem', { name: /Brainstorm/ }).click();
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await expect(tools.getByRole('button', { name: 'My colour #12AB9F' })).toBeVisible();
});

test('a notebook page takes typing and handwriting at once', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = page.getByRole('region', { name: 'Notebook' });
  await notebook
    .getByRole('button', { name: /^(New page|Start writing)$/ })
    .last()
    .click();
  // The first line is the title, and Enter goes on under it.
  await page.keyboard.type('Bakery');
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Bakery');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Sketches');
  await expect(notebook.getByLabel('Text of the page')).toContainText('Sketches');

  // The Pencil needs no button; the mouse does.
  const DRAWN = '.ds-drawing canvas';
  const box = (await notebook.getByLabel('Text of the page').boundingBox())!;
  const { mouse, pen } = await pointers(page);
  const y = box.y + 160;
  await pen([box.x + 40, y], [box.x + 240, y]);
  await expect(notebook.locator('.ds-drawing')).toHaveCount(1);
  await expect.poll(() => inkOn(page, DRAWN)).toBeGreaterThan(0.3);
  if (!(await notebook.getByRole('toolbar', { name: 'Writing tools' }).isVisible()))
    await notebook.getByRole('button', { name: 'Write by hand' }).click();
  const pixels = () =>
    page
      .locator(DRAWN)
      .last()
      .evaluate((el: HTMLCanvasElement) => {
        const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
        let filled = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) filled++;
        return filled;
      });
  const one = await pixels();
  await mouse([box.x + 40, y + 50], [box.x + 240, y + 50]);
  await expect.poll(pixels).toBeGreaterThan(one * 1.3);
  await notebook
    .getByRole('toolbar', { name: 'Writing tools' })
    .getByRole('button', { name: 'Undo' })
    .click();
  await expect.poll(async () => Math.abs((await pixels()) - one) / one).toBeLessThan(0.05);

  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await expect(notebook.getByLabel('Text of the page')).toContainText('Sketches');
  await expect.poll(async () => Math.abs((await pixels()) - one) / one).toBeLessThan(0.05);
});
