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

test('a drawing on a notebook page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = page.getByRole('region', { name: 'Notebook' });
  await notebook.getByRole('button', { name: 'New notebook' }).last().click();
  await notebook.getByLabel('Title of the page').fill('Sketches');
  await notebook.getByLabel('Title of the page').press('Enter');
  await page.keyboard.type('/drawing');
  await page.keyboard.press('Enter');
  const area = notebook.locator('.ds-drawing canvas');
  await area.scrollIntoViewIfNeeded();
  const box = (await area.boundingBox())!;
  const { mouse, pen } = await pointers(page);
  await mouse([box.x + 40, box.y + 60], [box.x + 240, box.y + 60]);
  await expect.poll(() => inkOn(page, '.ds-drawing canvas')).toBeGreaterThan(0.5);
  const one = await inkOn(page, '.ds-drawing canvas');
  await pen([box.x + 40, box.y + 120], [box.x + 240, box.y + 120]);
  await expect.poll(() => inkOn(page, '.ds-drawing canvas')).toBeGreaterThan(one * 1.3);
  await notebook.locator('.ds-drawing').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => inkOn(page, '.ds-drawing canvas')).toBeCloseTo(one, 1);

  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await notebook.getByRole('button', { name: 'Sketches', exact: true }).click();
  await expect.poll(() => inkOn(page, '.ds-drawing canvas')).toBeCloseTo(one, 1);
});
