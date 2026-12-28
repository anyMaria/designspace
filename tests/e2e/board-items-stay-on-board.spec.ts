import { test, expect } from '@playwright/test';
import { newBoard } from './helpers/boards';

test('a file dropped on a board stays there until it is added to the Library', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/?seed=demo', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  // Baseline: how many items the seeded Library map already has.
  await page.keyboard.press('Control+a');
  await expect(page.getByText(/^\d+ items$/)).toBeVisible();
  const libraryBefore = Number((await page.getByText(/^\d+ items$/).textContent())?.split(' ')[0]);

  // Create and switch to a new, empty board.
  await newBoard(page);
  await page.waitForTimeout(300);

  const buffer = await page.evaluate(() => {
    const b64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const binary = atob(b64);
    return Array.from(binary, (c) => c.charCodeAt(0));
  });

  // Drop one file onto the board's canvas.
  await page.evaluate((bytes) => {
    const file = new File([new Uint8Array(bytes)], 'dropped-on-board.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    document.body.dispatchEvent(
      new DragEvent('drop', {
        dataTransfer: dt,
        bubbles: true,
        cancelable: true,
        clientX: 400,
        clientY: 300,
      }),
    );
  }, buffer);
  await page.waitForTimeout(1000);

  // The board itself now has exactly the one dropped item. (A single selected item switches the
  // panel to Details rather than showing an "N items" count — that only appears for 2+, per
  // Shell.tsx — so check the List panel's own tile count instead.)
  await page.getByRole('tab', { name: 'List' }).click();
  await page.waitForTimeout(200);
  await expect(page.locator('button.ds-list-tile')).toHaveCount(1);

  // The Library doesn't have it: not on the map, not in the list.
  const goTo = async (name: string) => {
    await page.getByRole('button', { name: 'Switch space' }).click();
    await page.getByRole('menuitem', { name }).first().click();
    await page.waitForTimeout(300);
  };
  const expectInLibrary = async (count: number) => {
    await page.keyboard.press('Control+a');
    await expect(page.getByText(`${count} items`, { exact: true })).toBeVisible();
  };
  await goTo('Library');
  await expectInLibrary(libraryBefore);

  // "Add to Library" on the board brings it in.
  await goTo('Untitled');
  await page.getByRole('tab', { name: 'List' }).click();
  await page.locator('button.ds-list-tile').click();
  await page.waitForTimeout(800);
  const canvas = await page.locator('canvas').first().boundingBox();
  await page.mouse.click(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2, {
    button: 'right',
  });
  await page.getByRole('menuitem', { name: 'Add to Library' }).click();
  await expect(page.getByText('Added to your Library')).toBeVisible();
  await goTo('Library');
  await expectInLibrary(libraryBefore + 1);

  expect(errors, errors.join('\n')).toEqual([]);
});
