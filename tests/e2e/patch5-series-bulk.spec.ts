import { expect, test, type Page } from '@playwright/test';

/** How much of the minimap is covered by cards. */
const covered = (page: Page): Promise<number> =>
  page
    .getByRole('complementary', { name: 'Minimap' })
    .or(page.getByTestId('minimap'))
    .first()
    .locator('canvas')
    .evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
      return n;
    });

test('adding everything to a series leaves it on the map, and Ctrl+Z takes it back', async ({
  page,
}) => {
  await page.goto('/?seed=demo', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.locator('canvas').first().click();
  await page.keyboard.press('Shift+Digit1');
  await page.keyboard.press('Control+a');
  const count = await page.getByText(/^\d+ items$/).textContent();
  await page.waitForTimeout(500);
  const before = await covered(page);
  const field = page.getByRole('combobox', { name: 'Series', exact: true });

  await field.fill('Everything');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Style study' }).click();
  await expect(page.getByText(`${count} are now part of Everything`)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await covered(page)).toBeGreaterThan(before * 0.95);
  await page.screenshot({ path: 'test-results/series-bulk.png' });

  // Twice at once, right away: the tag (its field still has the cursor) and then the series.
  await page.getByRole('combobox', { name: 'Tags' }).fill('whimsy');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(field).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Everything' })).toHaveCount(0);
  await expect(page.getByText('whimsy')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByRole('button', { name: 'Open Everything' })).toBeVisible();

  // One card for the series is a choice.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page
    .getByRole('tab', { name: 'Canvas' })
    .or(page.getByRole('button', { name: 'Canvas', exact: true }))
    .first()
    .click();
  await page.getByRole('switch', { name: 'Stack a series on the Library map' }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const stacked = await covered(page);
  expect(stacked).toBeLessThan(before);
});
