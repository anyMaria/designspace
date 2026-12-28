import { test, expect } from '@playwright/test';
import { newBoard } from './helpers/boards';

test('a notebook page holds text, pictures and links to the library, and saves itself', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles('tests/e2e/fixtures/red-square.png');
  await expect(page.getByText('Added 1 item')).toBeVisible();

  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = page.getByRole('region', { name: 'Notebook' });
  await notebook.getByRole('button', { name: 'New notebook' }).last().click();
  await notebook.getByLabel('Title of the page').fill('Figma basics');
  await notebook.getByLabel('Title of the page').press('Enter');
  await page.keyboard.type('Colours from @red');
  await expect(page.getByRole('option', { name: 'red-square' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(notebook.locator('.ds-item-link')).toHaveText('red-square');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/to-do');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Make a frame');
  await notebook.locator('input[type=file]').setInputFiles('tests/e2e/fixtures/wide-circle.png');
  await expect(notebook.locator('.ds-page-item')).toHaveCount(1);
  const list = await notebook.getByLabel('Notebooks and pages').boundingBox();
  const title = await notebook.getByLabel('Title of the page').boundingBox();
  expect(title!.x).toBeGreaterThan(list!.x + list!.width); // beside the list, not under it

  // A second page that names the first one.
  await notebook.getByRole('button', { name: /^New page in/ }).click();
  await notebook.getByLabel('Title of the page').fill('Next steps');
  await notebook.getByLabel('Text of the page').click();
  await page.keyboard.type('After @figma');
  await page.keyboard.press('Enter');
  await notebook.locator('.ds-item-link').click();
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Figma basics');
  await expect(notebook.getByLabel('Mentioned in')).toContainText('Next steps');

  // It is all there after the app starts again, and the picture is not on the map or in the list.
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(page.locator('button.ds-list-tile')).toHaveCount(1);
  await page.locator('button.ds-list-tile').click();
  await page.getByRole('button', { name: 'New notebook › Figma basics', exact: true }).click();
  await expect(notebook.locator('li[data-checked]')).toContainText('Make a frame');
  await expect(notebook.locator('.ds-page-item img')).toBeVisible();

  // On a phone the page takes the screen, and the list comes back with the arrow.
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(notebook.getByLabel('Notebooks and pages')).toBeHidden();
  expect(await notebook.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await notebook.getByRole('button', { name: 'All pages' }).click();
  await notebook.getByLabel('Search in pages…').fill('after');
  await expect(notebook.locator('.ds-notebook__page')).toContainText(['Next steps']);
  await page.setViewportSize({ width: 1280, height: 800 });
  await notebook.locator('.ds-notebook__page').click();

  // On a board it is a card; a double-click opens the page again.
  await notebook.getByRole('button', { name: 'Close' }).last().click();
  await newBoard(page, 'Learning');
  await page.getByRole('button', { name: 'Notebook', exact: true }).click();
  await notebook.getByRole('button', { name: 'Next steps' }).click();
  await notebook.getByRole('button', { name: 'More for this page' }).click();
  await page.getByRole('menuitem', { name: 'Put on Learning' }).click();
  await notebook.getByRole('button', { name: 'Close' }).last().click();
  await expect(notebook).toBeHidden();
  await page.mouse.dblclick(640, 400);
  await expect(notebook.getByLabel('Title of the page')).toHaveValue('Next steps');
  expect(errors).toEqual([]);
});
