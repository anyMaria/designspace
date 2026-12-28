// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimedOp, ClaudeStatus, SharedPlace } from '../../src/sync/claudeTypes';
import { ORIGIN, SETUP_KEY, startLocalWorker, type LocalWorker } from './localWorker';

/** Claude's way in: signing in, what it can see, and what it can do. */

let local: LocalWorker;
beforeAll(async () => {
  local = await startLocalWorker();
});
afterAll(() => local.dispose());
beforeEach(() => local.reset());
afterEach(() => vi.unstubAllGlobals());

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'a-verifier-that-only-claude-knows-0123456789';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const BOARD = '01J0000000000000000000000A';
const NOTEBOOK = '01J0000000000000000000000B';
const PAGE = '01J0000000000000000000000C';
const ITEM = '01J0000000000000000000000D';

const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  local.fetch(path, { method: 'POST', body, headers });
const read = async <T>(response: Response): Promise<T> => (await response.json()) as T;

type Pc = (method: string, path: string, json?: unknown) => Promise<Response>;
async function connectPc(): Promise<Pc> {
  const { token } = await read<{ token: string }>(
    await post('/api/setup', JSON.stringify({ key: SETUP_KEY, name: 'PC' })),
  );
  return (method, path, json) =>
    local.fetch(path, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
}

const authorizePath = (changes: Record<string, string> = {}): string =>
  `/api/claude/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: 'claude',
    redirect_uri: CALLBACK,
    state: 'the state',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    ...changes,
  })}`;
const typeCode = (code: string, headers = { Origin: ORIGIN }): Promise<Response> =>
  post(authorizePath(), new URLSearchParams({ code }).toString(), headers);
const askToken = (form: Record<string, string>): Promise<Response> =>
  post('/api/claude/token', new URLSearchParams(form).toString());

interface Tokens {
  access_token: string;
  refresh_token: string;
}
async function signIn(pc: Pc): Promise<Tokens> {
  const { code } = await read<{ code: string }>(await pc('POST', '/api/claude/code'));
  const response = await typeCode(code.toLowerCase());
  expect(response.status).toBe(303);
  const back = new URL(response.headers.get('Location') ?? '');
  expect(back.origin + back.pathname).toBe(CALLBACK);
  expect(back.searchParams.get('state')).toBe('the state');
  const form = {
    grant_type: 'authorization_code',
    code: back.searchParams.get('code') ?? '',
    redirect_uri: CALLBACK,
    code_verifier: VERIFIER,
  };
  const tokens = await askToken(form);
  expect(tokens.status).toBe(200);
  expect((await askToken(form)).status).toBe(400); // once
  return read<Tokens>(tokens);
}

interface Result {
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
  isError?: boolean;
}
const rpc = (token: string, method: string, params?: unknown): Promise<Response> =>
  post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), {
    Authorization: `Bearer ${token}`,
  });
async function use(token: string, name: string, args: object = {}): Promise<Result> {
  const response = await rpc(token, 'tools/call', { name, arguments: args });
  expect(response.status).toBe(200);
  return (await read<{ result: Result }>(response)).result;
}
const textOf = (result: Result): string => result.content[0].text ?? '';
const dataOf = (result: Result): Record<string, unknown> =>
  JSON.parse(textOf(result)) as Record<string, unknown>;

const board: SharedPlace = {
  id: BOARD,
  kind: 'board',
  name: 'Branding',
  items: [{ id: ITEM, kind: 'image', title: 'Poster', tags: ['Swiss'], thumb: 2 }],
};
const notebook: SharedPlace = {
  id: NOTEBOOK,
  kind: 'notebook',
  name: 'Research',
  pages: [{ id: PAGE, title: 'Posters', text: 'Grids first.' }],
};
const share = (pc: Pc, place: SharedPlace, hash = 'h1'): Promise<Response> =>
  pc('PUT', `/api/claude/places/${place.id}`, { hash, place });
const claim = async (pc: Pc): Promise<ClaimedOp[]> =>
  (await read<{ ops: ClaimedOp[] }>(await pc('POST', '/api/claude/claim?links=1'))).ops;

/** The web, as the Worker sees it. */
function web(pages: Record<string, () => Response>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', (address: string) => {
    asked.push(address);
    return Promise.resolve(pages[address]?.() ?? new Response('no', { status: 403 }));
  });
  return asked;
}
const PNG = new Uint8Array([137, 80, 78, 71]);
const png = (): Response => new Response(PNG, { headers: { 'Content-Type': 'image/png' } });

describe('signing in', () => {
  it('tells Claude where to go, and lets nobody in without the code', async () => {
    const pc = await connectPc();
    const refused = await post('/mcp', '{}');
    expect(refused.status).toBe(401);
    const where = /resource_metadata="([^"]+)"/.exec(refused.headers.get('WWW-Authenticate') ?? '');
    const resource = await read<{ resource: string; authorization_servers: string[] }>(
      await local.fetch(new URL(where?.[1] ?? '').pathname, {}),
    );
    expect(resource).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    const server = await read<Record<string, unknown>>(
      await local.fetch('/.well-known/oauth-authorization-server', {}),
    );
    expect(server).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ['S256'] });
    const made = await post(
      '/api/claude/register',
      JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK] }),
    );
    expect(made.status).toBe(201);

    const page = await local.fetch(authorizePath(), {});
    expect(page.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('Let Claude into Designspace');
    expect((await typeCode('AAAA-AAAA')).status).toBe(403);
    const { access_token } = await signIn(pc);
    expect((await rpc(access_token, 'ping')).status).toBe(200);
    // The token of a device is not Claude's, and Claude's is not a device's.
    const asDevice = await local.fetch('/api/claude', {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    expect(asDevice.status).toBe(401);
    expect((await pc('POST', '/mcp', {})).status).toBe(401);
  });

  it('never sends anyone to another site', async () => {
    for (const changes of [
      { redirect_uri: 'https://evil.test/callback' },
      { redirect_uri: 'https://claude.ai.evil.test/api/mcp/auth_callback' },
      { code_challenge: '' },
      { code_challenge_method: 'plain' },
    ])
      expect((await local.fetch(authorizePath(changes), {})).status).toBe(400);
    const bad = JSON.stringify({ redirect_uris: ['https://evil.test/callback'] });
    expect((await post('/api/claude/register', bad)).status).toBe(400);
    const pc = await connectPc();
    const { code } = await read<{ code: string }>(await pc('POST', '/api/claude/code'));
    expect((await typeCode(code, { Origin: 'https://evil.test' })).status).toBe(403);
  });

  it('cancels a code after ten wrong guesses', async () => {
    const pc = await connectPc();
    const { code } = await read<{ code: string }>(await pc('POST', '/api/claude/code'));
    for (let i = 0; i < 10; i++) expect((await typeCode('ZZZZ-ZZZZ')).status).toBe(403);
    expect((await typeCode(code)).status).toBe(403);
  });

  it('renews, and stops at once when the owner disconnects it', async () => {
    const pc = await connectPc();
    const first = await signIn(pc);
    const refresh = { grant_type: 'refresh_token', refresh_token: first.refresh_token };
    const second = await read<Tokens>(await askToken(refresh));
    expect((await rpc(second.access_token, 'ping')).status).toBe(200);
    await share(pc, board);
    expect((await pc('DELETE', '/api/claude')).status).toBe(200);
    expect((await rpc(second.access_token, 'ping')).status).toBe(401);
    expect((await askToken({ ...refresh, refresh_token: second.refresh_token })).status).toBe(400);
    const status = await read<ClaudeStatus>(await pc('GET', '/api/claude'));
    expect(status).toEqual({ connected: false, waiting: 0, places: {} });
    expect((await share(pc, board)).status).toBe(409); // nothing leaves home any more
  });
});

describe('in a conversation', () => {
  let pc: Pc;
  let token: string;
  beforeEach(async () => {
    pc = await connectPc();
    token = (await signIn(pc)).access_token;
  });

  it('speaks the protocol, and has nothing that deletes', async () => {
    const hello = await read<{ result: { protocolVersion: string } }>(
      await rpc(token, 'initialize', { protocolVersion: '2025-06-18' }),
    );
    expect(hello.result.protocolVersion).toBe('2025-06-18');
    const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect((await post('/mcp', note, { Authorization: `Bearer ${token}` })).status).toBe(202);
    const { result } = await read<{ result: { tools: { name: string; annotations: object }[] } }>(
      await rpc(token, 'tools/list'),
    );
    expect(result.tools.map((t) => t.name)).toEqual([
      'list_shared',
      'read_notebook',
      'read_page',
      'read_board',
      'look_at_item',
      'write_page',
      'add_to_page',
      'add_to_board',
      'add_tags',
    ]);
    for (const tool of result.tools)
      expect(tool.annotations).not.toMatchObject({ destructiveHint: true });
  });

  it('sees only what is shared', async () => {
    expect(textOf(await use(token, 'list_shared'))).toContain('Nothing is shared yet');
    await share(pc, board);
    await share(pc, notebook);
    expect(dataOf(await use(token, 'list_shared'))).toEqual({
      notebooks: [{ id: NOTEBOOK, name: 'Research', pages: 1 }],
      mood_boards: [{ id: BOARD, name: 'Branding', items: 1 }],
    });
    expect(textOf(await use(token, 'read_page', { page_id: PAGE }))).toContain('Grids first.');
    const { items } = dataOf(await use(token, 'read_board', { board_id: BOARD }));
    expect(items).toEqual([
      { id: ITEM, kind: 'image', title: 'Poster', tags: ['Swiss'], has_picture: true },
    ]);
    await local.env.FILES.put(`t/${ITEM}/2-t512`, PNG, {
      httpMetadata: { contentType: 'image/png' },
    });
    const look = await use(token, 'look_at_item', { item_id: ITEM });
    expect(look.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' });

    expect((await pc('DELETE', `/api/claude/places/${BOARD}`)).status).toBe(200);
    for (const [name, args] of [
      ['read_board', { board_id: BOARD }],
      ['look_at_item', { item_id: ITEM }],
      ['add_to_board', { board_id: BOARD, things: [{ note: 'x' }] }],
      ['add_tags', { board_id: BOARD, item_ids: [ITEM], tags: ['x'] }],
    ] as const)
      expect((await use(token, name, args)).isError, name).toBe(true);
    expect(await claim(pc)).toEqual([]);
  });

  it('writes a page with pictures, and adds to one', async () => {
    await share(pc, notebook);
    web({ 'https://a.test/poster.png': png });
    const wrote = dataOf(
      await use(token, 'write_page', {
        notebook_id: NOTEBOOK,
        title: 'Swiss posters',
        text: 'One: ![A poster](https://a.test/poster.png) and ![Two](https://b.test/no.jpg)',
      }),
    );
    expect(wrote.pictures).toBe(1);
    expect(wrote.not_added).toEqual(['https://b.test/no.jpg: the site refused it (403)']);
    // Claude can go on with its page before a device has it.
    const more = { page_id: wrote.page_id, text: '- [ ] Visit the museum' };
    expect((await use(token, 'add_to_page', more)).isError).toBeUndefined();
    expect(textOf(await use(token, 'read_page', { page_id: wrote.page_id }))).toContain('museum');
    expect((await share(pc, notebook)).status).toBe(409); // Claude's come first

    const ops = await claim(pc);
    expect(ops.map((o) => o.op.type)).toEqual(['page', 'append']);
    const [{ op }] = ops;
    if (op.type !== 'page') throw new Error('not a page');
    expect(op.text).toBe(
      `One: \n\n![A poster](item:${op.pictures[0].id})\n\n and [Two](https://b.test/no.jpg)`,
    );
    const file = await pc('GET', `/api/claude/files/${op.pictures[0].file}`);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);

    for (const { id } of ops) await pc('DELETE', `/api/claude/ops/${id}`);
    expect((await local.env.FILES.list({ prefix: 'i/' })).objects).toEqual([]);
    expect((await share(pc, notebook)).status).toBe(200);
  });

  it('links to what is shared, and keeps that from an app that would lose the links', async () => {
    await share(pc, board);
    await share(pc, notebook);
    const text = `See [Poster](item:${ITEM}), [Posters](item:${PAGE}), [No](item:${NOTEBOOK}) ![P](item:${ITEM})`;
    await use(token, 'add_to_page', { page_id: PAGE, text: 'Before' });
    const wrote = dataOf(await use(token, 'add_to_page', { page_id: PAGE, text }));
    expect(wrote.links).toBe(2);
    expect(wrote.not_added).toEqual([`item:${NOTEBOOK}: nothing with this id is shared`]);
    await use(token, 'add_to_page', { page_id: PAGE, text: 'After' });

    const old = await read<{ ops: ClaimedOp[] }>(await pc('POST', '/api/claude/claim'));
    expect(old.ops.map(({ op }) => op.type === 'append' && op.text)).toEqual(['Before']);
    const ops = await claim(pc);
    expect(ops).toHaveLength(3);
    expect(ops[1].op).toMatchObject({
      text: `See [Poster](item:${ITEM}), [Posters](item:${PAGE}), No \n\n![P](item:${ITEM})`,
      pictures: [],
      linked: [ITEM, PAGE],
    });
  });

  it('puts pictures, links and notes with tags on a board', async () => {
    await share(pc, board);
    const asked = web({
      'https://a.test/1.png': png,
      'https://a.test/page': () =>
        new Response('<html>', { headers: { 'Content-Type': 'text/html' } }),
    });
    const added = dataOf(
      await use(token, 'add_to_board', {
        board_id: BOARD,
        things: [
          {
            picture_url: 'https://a.test/1.png',
            page_url: 'https://a.test/about',
            title: 'Neue Grafik',
            note: 'The grid',
            tags: ['#Swiss', 'Swiss', 'grid'],
          },
          { picture_url: 'https://a.test/page', page_url: 'https://a.test/page', title: 'Two' },
          { picture_url: 'http://127.0.0.1/x.png' },
          { picture_url: `${ORIGIN}/api/sync` },
          { note: 'Look for more' },
        ],
      }),
    );
    expect(asked).toEqual(['https://a.test/1.png', 'https://a.test/page']);
    expect(added.not_added).toHaveLength(3);
    const [{ op }] = await claim(pc);
    if (op.type !== 'things') throw new Error('not things');
    expect(op.things).toMatchObject([
      {
        kind: 'picture',
        tags: ['Swiss', 'grid'],
        note: 'The grid',
        picture: { name: 'Neue Grafik.png', source: 'https://a.test/about' },
      },
      { kind: 'link', url: 'https://a.test/page', title: 'Two' },
      { kind: 'note', text: 'Look for more' },
    ]);
    const tag = { board_id: BOARD, item_ids: [op.things[0].id, ITEM, 'other'], tags: ['60s'] };
    expect(dataOf(await use(token, 'add_tags', tag)).tagged).toBe(2);
    const { items } = dataOf(await use(token, 'read_board', { board_id: BOARD }));
    expect((items as { tags: string[] }[]).at(-1)?.tags).toEqual(['Swiss', '60s']);
  });
});
