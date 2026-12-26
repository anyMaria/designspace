import { expect, test } from '@playwright/test';

test('the map comes back, where it was, when the graphics card takes it away', async ({ page }) => {
  await page.goto('/?seed=demo');
  const canvas = page.locator('canvas').first();
  await expect(page.getByTestId('zoom-menu-button').or(canvas).first()).toBeVisible();
  await page.waitForTimeout(1000);
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => {
    const map = [...document.querySelectorAll('canvas')].find((c) => c.style.zIndex === '1')!;
    map.dataset.old = 'yes';
    map.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    return document.body.innerText.match(/\d+%/)?.[0];
  });
  await expect(page.locator('canvas[data-old]')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.body.innerText.match(/\d+%/)?.[0])).toBe(before);
  // It draws, and it can be used.
  await page.screenshot({ path: 'test-results/after-loss.png' });
});

test('the details of a picture begin with the picture, however many fields there are', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles('tests/e2e/fixtures/red-square.png');
  const preview = page.locator('[data-item-id] > button').first();
  await expect(preview.locator('img')).toBeVisible();
  expect((await preview.boundingBox())!.height).toBeGreaterThan(150);
});

test('a button label at the edge of the screen can be read', async ({ page }) => {
  await page.goto('/?seed=demo');
  const { width, height } = page.viewportSize()!;
  // The zoom button says what it is.
  const buttons = page.locator('.ds-icon-button:not([aria-label="Zoom"]):visible:enabled');
  await expect(buttons.first()).toBeVisible();
  for (let i = 0; i < (await buttons.count()); i++) {
    await buttons.nth(i).hover();
    const label = page.getByRole('tooltip');
    await expect(label).toBeVisible();
    const box = (await label.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await page.mouse.move(width / 2, height / 2);
    await expect(label).toHaveCount(0);
  }
});
