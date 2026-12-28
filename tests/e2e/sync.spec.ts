import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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

/** What the Claude app does: sign in with the code from the app, then use a tool. */
async function connectClaude(pc: Page): Promise<(name: string, args?: object) => Promise<string>> {
  await pc.getByRole('dialog').getByRole('button', { name: 'Claude', exact: true }).click();
  // The local Worker may remember an earlier run.
  const address = pc.getByText('/mcp');
  const disconnect = pc.getByRole('button', { name: 'Disconnect Claude' });
  await expect(address.or(disconnect)).toBeVisible();
  await pc.waitForTimeout(500);
  if (await disconnect.isVisible()) {
    pc.once('dialog', (dialog) => void dialog.accept());
    await disconnect.click();
  }
  await expect(address).toBeVisible();
  await pc.getByRole('button', { name: 'Connect Claude' }).click();
  const code = (await pc.locator('.ds-sync__pair-code').textContent()) ?? '';

  const verifier = 'a-verifier-that-only-the-test-knows-0123456789';
  const listener = createServer((_, answer) => answer.end('Back in Claude')).listen(0);
  const callback = `http://localhost:${(listener.address() as AddressInfo).port}/callback`;
  const page = await pc.context().newPage();
  await page.goto(
    `${WEB}api/claude/authorize?${new URLSearchParams({
      response_type: 'code',
      client_id: 'claude',
      redirect_uri: callback,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`,
  );
  await page.getByLabel('Code').fill(code);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('Back in Claude')).toBeVisible();
  const grant = new URL(page.url()).searchParams.get('code') ?? '';
  await page.close();
  listener.close();

  const answer = await fetch(`${WEB}api/claude/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: grant,
      redirect_uri: callback,
      code_verifier: verifier,
    }),
  });
  const { access_token } = (await answer.json()) as { access_token: string };
  await expect(pc.getByText('Claude is connected')).toBeVisible();
  return async (name, args = {}) => {
    const response = await fetch(`${WEB}mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const { result } = (await response.json()) as { result: { content: { text: string }[] } };
    return result.content[0].text;
  };
}

test('Claude writes in a shared notebook and on a shared board, and nowhere else', async ({
  browser,
}) => {
  const pc = await startPc(browser);
  await pc.getByRole('button', { name: 'Notebook', exact: true }).click();
  const notebook = pc.getByRole('region', { name: 'Notebook' });
  await notebook.getByRole('button', { name: 'New notebook' }).last().click();
  await notebook.getByLabel('Title of the page').fill('First thoughts');
  await pc.waitForTimeout(1500);
  await notebook.getByRole('button', { name: 'Close' }).click();
  await newBoard(pc, 'Branding');
  await pc.locator('input[type=file]').first().setInputFiles('tests/e2e/fixtures/red-square.png');
  await expect(pc.getByText('Added 1 item')).toBeVisible();
  await connectPc(pc);
  const claude = await connectClaude(pc);
  expect(await claude('list_shared')).toContain('Nothing is shared yet');

  const settings = pc.getByRole('dialog');
  await settings.getByRole('switch', { name: 'New notebook' }).click();
  await settings.getByRole('switch', { name: 'Branding' }).click();
  await expect.poll(() => claude('list_shared'), { timeout: 15_000 }).toContain('Branding');
  const shared = JSON.parse(await claude('list_shared')) as Record<string, { id: string }[]>;
  const boardId = shared.mood_boards[0].id;
  const board = JSON.parse(await claude('read_board', { board_id: boardId })) as typeof shared;
  await claude('write_page', {
    notebook_id: shared.notebooks[0].id,
    title: 'Swiss posters',
    text: `## Grids\n\nLike [The red one](item:${board.items[0].id})\n\n- [ ] Visit the museum`,
  });
  await claude('add_to_board', {
    board_id: boardId,
    things: [{ note: 'Less, but better', tags: ['Swiss'] }],
  });

  await settings.getByRole('button', { name: 'Phone & iPad' }).click();
  await settings.getByRole('button', { name: 'Sync now' }).click();
  await expect(pc.getByText('Claude added 2 things while you were talking')).toBeVisible();
  await pc.keyboard.press('Escape');
  await pc.getByRole('tab', { name: 'List' }).click();
  await expect(pc.getByText('Less, but better').first()).toBeAttached();
  await pc.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(pc.getByLabel('Title of the page')).toHaveValue('Swiss posters');
  await expect(pc.getByLabel('Text of the page')).toContainText('Visit the museum');
  await expect(pc.getByLabel('Text of the page')).toContainText('Written by Claude');

  // The picture is only on the board. Its link opens it, also from the Library, and @ finds it.
  await notebook.getByRole('button', { name: 'Close' }).click();
  await pc.getByRole('button', { name: 'Switch space' }).click();
  await pc.getByRole('menuitem', { name: 'Library' }).first().click();
  await pc.getByRole('button', { name: 'Notebook', exact: true }).click();
  await notebook.getByText('Swiss posters').first().click();
  await pc.getByLabel('Text of the page').locator('p').last().click();
  await pc.keyboard.type('@red');
  await expect(pc.getByRole('option', { name: 'red-square' })).toBeVisible();
  await pc.keyboard.press('Enter');
  await expect(notebook.locator('.ds-item-link')).toHaveText(['The red one', 'red-square']);
  await notebook.locator('.ds-item-link').first().click();
  await expect(pc.locator('.ds-focus img').first()).toBeVisible();
  await pc.screenshot({ path: 'test-results/claude-link.png' });
  await pc.keyboard.press('Escape');

  // Off again: Claude can't see the notebook any more.
  await notebook
    .getByRole('button', { name: /More for New notebook/ })
    .last()
    .click();
  await pc.getByRole('menuitem', { name: 'Stop sharing with Claude' }).click();
  await expect.poll(() => claude('list_shared'), { timeout: 15_000 }).toContain('"notebooks": []');
});

test('a link sent to the address of the Shortcut arrives by itself', async ({ browser }) => {
  const pc = await startPc(browser);
  const phone = await startPhone(browser, await connectPc(pc));
  await phone.getByRole('button', { name: 'Settings' }).tap();
  await phone.getByRole('button', { name: 'Show me how' }).tap();
  await phone.getByRole('tab', { name: 'Français' }).tap();
  await expect(phone.getByText('Entrée du raccourci').first()).toBeVisible();
  await phone.screenshot({ path: 'test-results/shortcut-steps.png', fullPage: true });

  await expect(pc.getByText('example.com')).toHaveCount(0);

  // What the Shortcuts app does: a plain GET, with the shared link behind the address.
  const address = (await phone.getByText(/\/api\/send\/[0-9a-f]{64}\?$/).textContent()) ?? '';
  const sent = await fetch(`${address}https://example.com/poster?size=a3&by=someone`);
  expect(sent.status).toBe(200);

  await syncUntil(phone, pc, async () => {
    await expect(pc.getByText('example.com').first()).toBeAttached({ timeout: 2000 });
  });
});

test('a video link that is kept as a link on the phone is one on the PC', async ({ browser }) => {
  const pc = await startPc(browser);
  const phone = await startPhone(browser, await connectPc(pc));
  await phone.getByRole('button', { name: 'Add', exact: true }).tap();
  await phone.locator('.ds-m-sheet').getByRole('button', { name: 'Link' }).tap();
  await phone.getByLabel('Paste a link').fill('https://www.youtube.com/watch?v=abcdefg');
  await phone.keyboard.press('Enter');
  const tile = phone.locator('.ds-m-tile').first();
  await expect(tile.getByText('Still a link')).toBeVisible();
  await tile.tap();
  await expect(phone.getByRole('button', { name: 'Convert to video or pictures' })).toBeVisible();
  await phone.getByRole('button', { name: 'Keep as a link' }).tap();
  await expect(phone.getByText('Stays a link')).toBeVisible();
  await phone.screenshot({ path: 'test-results/phone-keep-link.png' });
  await phone.getByRole('button', { name: 'Back' }).tap();
  await expect(tile.getByText('Still a link')).toHaveCount(0);

  await phone.getByRole('button', { name: 'Settings' }).tap();
  await syncUntil(phone, pc, () => expect(pc.getByText('Inbox 1')).toBeAttached({ timeout: 1000 }));
  await pc.keyboard.press('Escape');
  await pc.getByRole('tab', { name: 'List' }).click();
  await expect(pc.locator('button.ds-list-tile')).toHaveCount(1);
  await expect(pc.getByText('Still a link')).toHaveCount(0);
});
