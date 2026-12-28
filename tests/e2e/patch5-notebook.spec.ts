import { expect, test, type Locator, type Page } from '@playwright/test';

const RED = 'tests/e2e/fixtures/red-square.png';
const WIDE = 'tests/e2e/fixtures/wide-circle.png';

/** A library with one picture, and a notebook with one page that names it. */
async function startPage(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles(RED);
  await expect(page.getByText('Added 1 item')).toBeVisible();
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = page.getByRole('region', { name: 'Notebook', exact: true });
  await notebook.getByRole('button', { name: 'New notebook' }).last().click();
  await notebook.getByLabel('Title of the page').fill('Little plan');
  await notebook.getByLabel('Title of the page').press('Enter');
  await page.keyboard.type('I like @red');
  await expect(page.getByRole('option', { name: 'red-square' })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('the most');
  return notebook;
}

test('an @ reference switches between a link and the picture, there and back', async ({ page }) => {
  const notebook = await startPage(page);
  const text = notebook.getByLabel('Text of the page');
  await notebook.getByRole('button', { name: 'Show it on the page' }).click();
  await expect(notebook.locator('.ds-page-item img')).toBeVisible();
  await expect(notebook.locator('.ds-item-link')).toHaveCount(0);
  await expect(text.locator('p').first()).toHaveText('I like');
  await page.waitForTimeout(3000); // saved by itself, and then kept by the browser
  await page.reload();
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await notebook.locator('.ds-page-item').hover();
  await notebook.getByRole('button', { name: 'Show as a link in the text' }).click();
  await expect(notebook.locator('.ds-page-item')).toHaveCount(0);
  await expect(text.locator('p').first()).toHaveText('I like red-square the most');
  await notebook.locator('.ds-item-link').click({ position: { x: 20, y: 8 } });
  await expect(page.getByRole('dialog').or(page.locator('.ds-focus')).first()).toBeVisible();
});

test('notebooks have covers, and pages have icons', async ({ page }) => {
  const notebook = await startPage(page);
  await notebook.getByRole('button', { name: 'Add an icon' }).click();
  await notebook.getByRole('button', { name: '🦄' }).click();
  await expect(notebook.getByRole('button', { name: 'Change the icon' })).toHaveText('🦄');
  await expect(notebook.locator('.ds-notebook__page')).toContainText('🦄');

  await notebook
    .getByRole('button', { name: /^More for/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Cover and icon…' }).click();
  const editor = page.getByRole('dialog', { name: /^Cover of/ });
  await editor.getByRole('button', { name: 'Sky' }).click();
  await editor.getByRole('button', { name: '🌈' }).click();
  await editor.getByLabel('A color of your own').fill('#336699');
  await expect(editor.locator('.ds-cover')).toHaveCSS('background-color', 'rgb(51, 102, 153)');
  await page.locator('.ds-cover-editor input[type=file]').setInputFiles(WIDE);
  await expect(editor.locator('.ds-cover__picture img')).toBeVisible();
  const box = (await editor.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: 'test-results/cover-editor.png' });
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(notebook).toBeVisible(); // only the editor was closed
  await page.waitForTimeout(3000);

  await page.reload();
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await notebook.getByRole('button', { name: 'All notebooks' }).click();
  const shelf = notebook.getByRole('group', { name: 'All notebooks' });
  await expect(shelf.locator('.ds-cover__picture img')).toBeVisible();
  await expect(shelf.locator('.ds-cover__icon')).toHaveText('🌈');
  await expect(shelf).toContainText('1 page');
  await page.screenshot({ path: 'test-results/shelf.png' });
  await shelf.getByRole('button').first().click();
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Little plan');
  await page.screenshot({ path: 'test-results/page.png' });
  // The cover's picture belongs to the notebook, not to the library.
  await notebook.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(page.locator('button.ds-list-tile')).toHaveCount(1);
});

test('a page on the map goes back to its notebook', async ({ page }) => {
  const notebook = await startPage(page);
  const putOn = async (): Promise<void> => {
    await notebook.getByRole('button', { name: 'More for this page' }).click();
    await page.getByRole('menuitem', { name: 'Put on Library' }).click();
    await notebook.getByRole('button', { name: 'Close' }).last().click();
    await page.keyboard.press('Shift+Digit1');
    await page.waitForTimeout(800);
  };
  const open = () => page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await putOn();
  await page.screenshot({ path: 'test-results/page-on-map.png' });

  // The page is beside the picture; find it by its menu.
  const { width, height } = page.viewportSize()!;
  const at = { x: 0, y: height / 2 };
  for (at.x = 60; at.x < width; at.x += 60) {
    await page.mouse.click(at.x, at.y, { button: 'right' });
    if (await page.getByRole('menuitem', { name: 'Open the page' }).isVisible()) break;
    await page.keyboard.press('Escape');
  }
  await page.getByRole('menuitem', { name: 'Put back in the notebook' }).click();
  await expect(page.getByText('The page is only in its notebook now.')).toBeVisible();
  await open();
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Little plan');

  // The Delete key does the same, instead of putting the page in the Trash.
  await putOn();
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('Delete');
  await expect(page.getByText('The page is only in its notebook now.').last()).toBeVisible();
  await open();
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Little plan');
});

test('while writing by hand nothing can be typed on, and then it can again', async ({ page }) => {
  const notebook = await startPage(page);
  const text = notebook.getByLabel('Text of the page');
  const title = notebook.getByLabel('Title of the page');
  await notebook.getByRole('button', { name: 'Write by hand' }).click();
  await expect(text).toHaveAttribute('contenteditable', 'false');
  await expect(title).toHaveJSProperty('readOnly', true);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 160, { steps: 8 });
  await page.mouse.up();
  await expect(notebook.locator('.ds-drawing')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(notebook.locator('.ds-drawing')).toHaveCount(0);
  await expect(text).toContainText('I like');
  await notebook.getByRole('button', { name: 'Write by hand' }).click();
  await expect(text).toHaveAttribute('contenteditable', 'true');
  await text.locator('p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' of all');
  await expect(text).toContainText('of all');
});
