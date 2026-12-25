import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { newBoard } from './helpers/boards';
import { inkOn, pointers } from './helpers/ink';

/** The whole way, with Cloudflare's own local server (`pnpm sync:dev`): a browser tab plays the PC
 * (`?sync=dev`), a phone-sized one runs the real web app. */

const WEB = 'http://localhost:8787/';
const SETUP_KEY = 'designspace-local-setup-key';
const FIXTURES = 'tests/e2e/fixtures';

test.describe.configure({ mode: 'serial' }); // there is one Worker, with one PC at a time

async function startPc(browser: Browser): Promise<Page> {
  const pc = await (await browser.newContext()).newPage();
  await pc.addInitScript(
    (key) => localStorage.setItem('designspace.sync.setupKey', key),
    SETUP_KEY,
  );
  await pc.goto('http://localhost:4173/?sync=dev');
  await expect(pc.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
  return pc;
}

async function connectPc(pc: Page): Promise<string> {
  await pc.keyboard.press('Control+,');
  await pc.getByRole('button', { name: 'Phone & iPad' }).click();
  await pc.getByLabel('Address of your Worker').fill('localhost:8787');
  await pc.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(pc.getByText('Up to date')).toBeVisible();
  await pc.getByRole('button', { name: 'Add a phone or tablet' }).click();
  const code = await pc.locator('.ds-sync__pair-code').textContent();
  return code ?? '';
}

async function startPhone(browser: Browser, code: string): Promise<Page> {
  const { defaultBrowserType: _, ...phone } = devices['iPhone 15'];
  const context = await browser.newContext({ ...phone, screen: phone.viewport });
  const page = await context.newPage();
  await page.goto(WEB);
  await page.getByRole('button', { name: 'Use it in the browser instead' }).tap();
  await page.getByLabel('Code').fill(code);
  await page.getByRole('button', { name: 'Connect' }).tap();
  await expect(page.getByRole('region', { name: 'Library' })).toBeVisible();
  return page;
}

/** Both devices sync by themselves within half a minute; this doesn't wait for it. */
async function syncUntil(phone: Page, pc: Page, arrived: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await phone.getByRole('button', { name: 'Sync now' }).tap({ timeout: 2000 });
    await pc.getByRole('button', { name: 'Sync now' }).click({ timeout: 2000 });
    await arrived();
  }).toPass();
}

test('what is added on one device appears on the other, also after being offline', async ({
  browser,
}) => {
  const pc = await startPc(browser);
  await pc
    .locator('input[type=file]')
    .first()
    .setInputFiles([`${FIXTURES}/wide-circle.png`, `${FIXTURES}/sample.webm`]);
  await expect(pc.getByText('Added 2 items')).toBeVisible();
  await pc.getByRole('tab', { name: 'List' }).click();
  const code = await connectPc(pc);
  const phone = await startPhone(browser, code);
  const tiles = phone.locator('.ds-m-tile');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first().locator('img')).toBeVisible();

  // Videos come in pieces, as Safari insists on.
  await phone.getByRole('button', { name: 'sample' }).tap();
  await phone.locator('.ds-m-preview').tap();
  await expect(async () => {
    const ready = await phone.locator('video').evaluate((v: HTMLVideoElement) => v.readyState);
    expect(ready).toBeGreaterThan(1);
  }).toPass();
  await phone.getByRole('button', { name: 'Close' }).first().tap();
  await phone.getByRole('button', { name: 'Back' }).tap();

  // A file from the phone lands in the PC's library.
  await phone.getByRole('button', { name: 'Add', exact: true }).tap();
  await phone
    .locator('.ds-m-sheet input[type=file]')
    .first()
    .setInputFiles(`${FIXTURES}/red-square.png`);
  await expect(tiles).toHaveCount(3);
  await phone.getByRole('button', { name: 'Settings' }).tap();
  await syncUntil(phone, pc, () => expect(pc.getByText('Inbox 3')).toBeAttached({ timeout: 1000 }));

  // Without internet: the app opens, shows everything, and keeps what is written.
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.context().setOffline(true);
  await phone.reload();
  await expect(tiles).toHaveCount(3);
  await expect(tiles.last().locator('img')).toBeVisible();
  await phone.getByRole('button', { name: 'Add', exact: true }).tap();
  await phone.locator('.ds-m-sheet').getByRole('button', { name: 'Note' }).tap();
  await expect(phone.locator('.ds-m-note [contenteditable]')).toBeFocused();
  await phone.keyboard.type('Written on the train');
  await phone.getByRole('button', { name: 'Done' }).tap();
  await expect(tiles).toHaveCount(4);

  await phone.context().setOffline(false);
  await phone.getByRole('button', { name: 'Settings' }).tap();
  await syncUntil(phone, pc, () =>
    expect(pc.getByText('Written on the train')).toBeAttached({ timeout: 1000 }),
  );
});

test('series, notebook pages and writing arrive on the other device', async ({ browser }) => {
  const pc = await startPc(browser);
  await pc.getByRole('button', { name: 'Templates', exact: true }).click();
  const series = pc.getByRole('region', { name: 'Series' });
  await series.getByRole('button', { name: 'Start a series' }).first().click();
  await series.getByLabel('Name of the series').fill('Hand poses');
  await series.getByRole('button', { name: 'Create' }).click();
  await series.locator('input[type=file]').setInputFiles(`${FIXTURES}/red-square.png`);
  await expect(series.locator('.ds-part')).toHaveCount(1);
  await series.getByRole('button', { name: 'Close' }).click();

  await pc.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = pc.getByRole('region', { name: 'Notebook' });
  await notebook.getByRole('button', { name: 'New notebook' }).last().click();
  await notebook.getByLabel('Title of the page').fill('Figma basics');
  await notebook.getByLabel('Title of the page').press('Enter');
  await pc.keyboard.type('Start with a frame');
  await pc.waitForTimeout(1500);
  await notebook.getByRole('button', { name: 'Close' }).click();

  await newBoard(pc, 'Brainstorm');
  await pc.keyboard.press('w');
  await (await pointers(pc)).mouse([500, 250], [700, 350]);
  await expect.poll(() => inkOn(pc)).toBeGreaterThan(0.3);
  await pc.keyboard.press('Escape');
  const before = await inkOn(pc);

  const phone = await startPhone(browser, await connectPc(pc));
  await phone.getByRole('button', { name: 'Notebook' }).tap();
  await phone.getByRole('button', { name: 'Figma basics' }).tap();
  await expect(phone.getByLabel('Text of the page')).toContainText('Start with a frame');
  await phone.getByRole('button', { name: 'Close' }).tap();
  await phone.getByRole('button', { name: 'Boards' }).tap();
  await phone.getByRole('button', { name: 'Templates' }).tap();
  await expect(phone.getByRole('button', { name: /Hand poses/ })).toBeVisible();
  await phone.getByRole('button', { name: 'Close' }).tap();

  // Writing with a finger on the phone, which the PC then shows.
  await phone.getByRole('button', { name: /Brainstorm/ }).tap();
  await expect.poll(() => inkOn(phone)).toBeGreaterThan(0);
  const onPhone = await inkOn(phone);
  await phone.getByRole('button', { name: 'Write', exact: true }).tap();
  await (await pointers(phone)).finger([80, 420], [300, 460]);
  await expect.poll(() => inkOn(phone)).toBeGreaterThan(onPhone * 1.05);
  await phone.getByRole('button', { name: 'Stop writing' }).tap();
  await phone.getByRole('button', { name: 'Back' }).tap();
  await phone.getByRole('button', { name: 'Library', exact: true }).tap();
  await phone.getByRole('button', { name: 'Settings' }).tap();
  await syncUntil(phone, pc, async () => expect(await inkOn(pc)).toBeGreaterThan(before * 1.05));
});
