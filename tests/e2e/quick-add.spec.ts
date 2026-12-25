import { test, expect, type Page } from '@playwright/test';
import { newBoard } from './helpers/boards';

/** Quick add as it looks beside a browser: 340 × 640. In this build the window can't resize itself,
 * so the test does it. */
async function drop(page: Page, text: string): Promise<void> {
  await page.getByRole('region', { name: 'Quick add' }).evaluate((el, value) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', value);
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, text);
}

test('Quick add takes many links and notes onto the chosen board', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await newBoard(page, 'Hand poses');
  await page.getByRole('button', { name: 'Quick add, beside your browser' }).click();
  await page.setViewportSize({ width: 340, height: 640 });
  const quick = page.getByRole('region', { name: 'Quick add' });
  await expect(quick.getByRole('button', { name: 'Switch space' })).toHaveText('Hand poses');

  await drop(page, 'https://example.com/part-1\nhttps://example.org/part-2');
  await expect(quick.getByRole('listitem')).toHaveCount(2);
  await drop(page, 'https://www.example.com/part-1/?utm_source=x'); // it is there already
  await expect(page.getByText('You already have this link')).toBeVisible();
  await expect(quick.getByRole('listitem')).toHaveCount(2);

  await quick.getByLabel('Why did you save example.com?').fill('The light');
  await quick.getByLabel('Why did you save example.com?').press('Enter');
  await quick.getByLabel('Write a note and press Enter').fill('Try this with ink');
  await quick.getByLabel('Write a note and press Enter').press('Enter');
  await expect(quick.getByRole('listitem')).toHaveCount(3);

  // Nothing sticks out of the small window.
  const overflow = await quick.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBe(0);

  await quick.getByRole('button', { name: 'Finish' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(quick).toBeHidden();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(page.locator('button.ds-list-tile')).toHaveCount(3);
  await page.locator('button.ds-list-tile').getByText('example.com').first().click();
  await expect(page.getByText('The light')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Collect while I copy adds links and leaves other text alone', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Quick add, beside your browser' }).click();
  await page.setViewportSize({ width: 340, height: 640 });
  const quick = page.getByRole('region', { name: 'Quick add' });
  const copy = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await copy('https://example.com/before');
  await quick.getByRole('switch', { name: 'Collect while I copy' }).click();
  await page.waitForTimeout(700);
  await copy('my secret password');
  await page.waitForTimeout(700);
  await expect(quick.getByRole('listitem')).toHaveCount(0);
  await copy('https://example.com/after');
  await expect(quick.getByRole('listitem')).toHaveCount(1);
});

test('Quick add fills in a series, shows one menu, and goes full screen for the details', async ({
  page,
}) => {
  await page.goto('/');
  // The app's own menu was used before: only Quick add's may open now.
  await page.getByRole('button', { name: 'Switch space' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Quick add, beside your browser' }).click();
  await page.setViewportSize({ width: 340, height: 640 });
  const quick = page.getByRole('region', { name: 'Quick add' });
  await quick.getByRole('button', { name: 'Switch space' }).click();
  await expect(page.getByRole('menu')).toHaveCount(1);
  await page.keyboard.press('Escape');

  await quick.getByLabel('Part of').selectOption('New series…');
  await quick.getByLabel('Name of the series').fill('Hand poses');
  await quick.getByRole('button', { name: 'Educational series' }).click();
  await drop(page, 'https://example.com/part-1\nhttps://example.com/part-2');
  await expect(quick.getByText('Part 2 of Hand poses')).toBeVisible();
  await quick.getByLabel('Key points').fill('Start with the palm');
  await quick.getByLabel('To try').click();
  expect(await quick.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  await quick.getByRole('button', { name: 'Full screen, add details' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(quick.getByLabel('Key points')).toHaveValue('Start with the palm');
  await expect(quick.getByRole('button', { name: 'Open on example.com' })).toBeVisible();
  await quick
    .getByRole('button', { name: /^Fill in more for/ })
    .last()
    .click();
  await expect(quick.getByText('Part 1 of Hand poses')).toBeVisible();
  await expect(quick.getByLabel('Key points')).toHaveValue('');
  await quick.getByRole('button', { name: 'Finish' }).click();
  await expect(quick).toBeHidden();
});
