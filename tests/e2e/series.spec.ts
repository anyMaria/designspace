import { test, expect, type Page } from '@playwright/test';

const FILES = ['red-square.png', 'wide-circle.png'].map((f) => `tests/e2e/fixtures/${f}`);

async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    document.body.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);
}

test('a series takes files and links as its parts, and is one stack on the map', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Series', exact: true }).click();
  const series = page.getByRole('region', { name: 'Series' });
  await series.getByRole('button', { name: 'New series' }).click();
  await series.getByLabel('Name of the series').fill('Hand poses');
  await series.getByRole('radio', { name: /Tutorial course/ }).check();
  await series.getByRole('button', { name: 'Create' }).click();

  await series.locator('input[type=file]').setInputFiles(FILES);
  const parts = series.locator('.ds-part');
  await expect(parts).toHaveCount(2);
  await paste(page, 'https://www.instagram.com/p/DAbc/');
  await expect(parts).toHaveCount(3);

  await parts.nth(0).getByLabel('What I learned').fill('Start with the palm');
  await parts.nth(0).getByRole('checkbox', { name: 'Lesson 1 done' }).click();
  await parts.nth(1).getByRole('button', { name: 'Join Lesson 2 with the one above' }).click();
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0).locator('.ds-part__item')).toHaveCount(2);

  await series.getByRole('button', { name: 'All series' }).click();
  await expect(series.getByText('1 of 2 done')).toBeVisible();
  // It fits a phone.
  await page.setViewportSize({ width: 375, height: 700 });
  await series.getByRole('button', { name: /Hand poses/ }).click();
  await expect(parts.nth(0).getByLabel('What I learned')).toHaveValue('Start with the palm');
  const scroll = series.locator('.ds-place__scroll');
  expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // On the Library map all of it is one card: choosing it chooses the three items.
  await series.getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Shift+Digit1');
  await page.waitForTimeout(700);
  await page.mouse.click(500, 400);
  await expect(page.getByText('3 selected').or(page.getByText('3 items'))).toBeVisible();
  await page.getByRole('button', { name: 'Open Hand poses' }).click();
  await expect(parts).toHaveCount(2);

  await series.getByRole('button', { name: 'Fields' }).click();
  await series.getByRole('button', { name: 'Remove series' }).click();
  await expect(series.getByText('Removed series (1)')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(series.getByRole('button', { name: /Hand poses/ })).toBeVisible();
  expect(errors).toEqual([]);
});
