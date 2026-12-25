// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanUp, handle } from '../src/app';
import type { Env } from '../src/env';
import { PART_SIZE, STORAGE } from '../src/env';
import { ORIGIN, SETUP_KEY, startLocalWorker, type LocalWorker } from './localWorker';

let local: LocalWorker;
let env: Env;
beforeAll(async () => {
  local = await startLocalWorker();
  env = local.env;
});
afterAll(() => local.dispose());

type Body = BodyInit | Uint8Array;
interface CallOptions {
  body?: Body;
  json?: unknown;
  headers?: Record<string, string>;
}
type Caller = (method: string, path: string, options?: CallOptions) => Promise<Response>;

function caller(auth: Record<string, string>): Caller {
  return (method, path, { body, json, headers } = {}) =>
    handle(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: { ...auth, ...headers },
        body: json !== undefined ? JSON.stringify(json) : (body as BodyInit | undefined),
        ...(body !== undefined ? { duplex: 'half' } : {}),
      } as RequestInit) as unknown as Parameters<typeof handle>[0],
      env,
    ) as unknown as Promise<Response>;
}
const anyone = caller({ Origin: ORIGIN });

async function data<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function connectPc(): Promise<Caller> {
  const response = await anyone('POST', '/api/setup', { json: { key: SETUP_KEY, name: 'PC' } });
  expect(response.status).toBe(200);
  const { token } = await data<{ token: string }>(response);
  return caller({ Authorization: `Bearer ${token}` });
}

async function pairPhone(pc: Caller): Promise<Caller> {
  const { code } = await data<{ code: string }>(await pc('POST', '/api/pair-code'));
  const response = await anyone('POST', '/api/pair', { json: { code, name: 'iPhone' } });
  expect(response.status).toBe(200);
  const cookie = response.headers.get('Set-Cookie') ?? '';
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(cookie).toContain('SameSite=Strict');
  return caller({ Cookie: cookie.split(';')[0], Origin: ORIGIN });
}

async function put(who: Caller, key: string, bytes: Uint8Array): Promise<Response> {
  return who('PUT', `/api/files/${key}`, {
    body: bytes,
    headers: {
      'X-Size': String(bytes.length),
      'X-Sha256': sha(bytes),
      'Content-Type': 'image/jpeg',
    },
  });
}

async function startLibrary(pc: Caller, epoch: string): Promise<void> {
  const bytes = new TextEncoder().encode(`snapshot of ${epoch}`);
  expect((await put(pc, `s/${epoch}`, bytes)).status).toBe(200);
  const response = await pc('POST', '/api/snapshot', {
    json: { key: `s/${epoch}`, epoch, seq: 0 },
  });
  expect(response.status).toBe(200);
}

const pull = async (who: Caller, epoch: string, cursor: number) =>
  data<{
    status: string;
    cursor: number;
    more: boolean;
    changes: { seq: number; body: string }[];
    pickups: { hash: string }[];
    requests: string[];
    storage: { used: number };
    waiting: number;
  }>(await who('GET', `/api/sync?epoch=${epoch}&cursor=${cursor}`));

let pc: Caller;
let phone: Caller;
beforeEach(async () => {
  await local.reset();
  pc = await connectPc();
  phone = await pairPhone(pc);
});

describe('devices', () => {
  it('needs the setup key to connect a PC', async () => {
    const wrong = await anyone('POST', '/api/setup', { json: { key: 'not the right key at all' } });
    expect(wrong.status).toBe(403);
    const none = { ...env, SETUP_KEY: undefined };
    const response = await handle(
      new Request(`${ORIGIN}/api/setup`, {
        method: 'POST',
        body: JSON.stringify({ key: '' }),
      }) as unknown as Parameters<typeof handle>[0],
      none,
    );
    expect(response.status).toBe(400);
  });

  it('refuses everything without a device', async () => {
    for (const path of ['/api/sync', '/api/storage', '/api/snapshot', '/api/files', '/api/devices'])
      expect((await anyone('GET', path)).status).toBe(401);
    expect((await anyone('GET', `/_media/${'a'.repeat(64)}.jpg`)).status).toBe(401);
  });

  it('accepts a pairing code once, however it is typed', async () => {
    const { code } = await data<{ code: string }>(await pc('POST', '/api/pair-code'));
    const typed = `${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}`;
    expect((await anyone('POST', '/api/pair', { json: { code: typed } })).status).toBe(200);
    expect((await anyone('POST', '/api/pair', { json: { code } })).status).toBe(403);
  });

  it('cancels the code after too many wrong guesses', async () => {
    const { code } = await data<{ code: string }>(await pc('POST', '/api/pair-code'));
    for (let i = 0; i < 20; i++)
      await anyone('POST', '/api/pair', { json: { code: `WRONG${100 + i}` } });
    expect((await anyone('POST', '/api/pair', { json: { code } })).status).toBe(403);
  });

  it('refuses an expired code', async () => {
    const { code } = await data<{ code: string }>(await pc('POST', '/api/pair-code'));
    await env.DB.prepare('UPDATE pair_codes SET expires_at = 1').run();
    expect((await anyone('POST', '/api/pair', { json: { code } })).status).toBe(403);
  });

  it('lets a signed-out device read and write nothing', async () => {
    await startLibrary(pc, 'E1');
    const { devices } = await data<{ devices: { id: string; kind: string }[] }>(
      await pc('GET', '/api/devices'),
    );
    const id = devices.find((d) => d.kind === 'phone')?.id;
    expect((await phone('GET', '/api/sync?epoch=E1&cursor=0')).status).toBe(200);
    expect((await pc('DELETE', `/api/devices/${id}`)).status).toBe(200);
    expect((await phone('GET', '/api/sync?epoch=E1&cursor=0')).status).toBe(401);
    expect((await phone('POST', '/api/push?epoch=E1&cursor=0', { body: '[]' })).status).toBe(401);
    expect((await put(phone, `o/${sha(randomBytes(4))}`, randomBytes(4))).status).toBe(401);
    expect((await phone('GET', '/api/snapshot')).status).toBe(401);
  });

  it('ignores the cookie when another site makes the request', async () => {
    const elsewhere = await phone('POST', '/api/push?epoch=E1&cursor=0', {
      body: '[]',
      headers: { Origin: 'https://evil.test' },
    });
    expect(elsewhere.status).toBe(403);
  });

  it('gives the Shortcut a key that can only add', async () => {
    await startLibrary(pc, 'E1');
    const { token } = await data<{ token: string }>(await phone('POST', '/api/shortcut'));
    const shortcut = caller({ Authorization: `Bearer ${token}` });
    expect((await shortcut('GET', '/api/sync?epoch=E1&cursor=0')).status).toBe(403);
    expect((await shortcut('GET', '/api/snapshot')).status).toBe(403);
    const added = await shortcut('POST', '/api/inbox', {
      json: { text: 'https://example.com' },
      headers: { 'Content-Type': 'application/json' },
    });
    expect(added.status).toBe(200);
  });

  it('keeps PC-only things to the PC', async () => {
    expect((await phone('POST', '/api/pair-code')).status).toBe(403);
    expect((await phone('POST', '/api/wipe')).status).toBe(403);
    expect((await phone('POST', '/api/files/delete', { json: { keys: [] } })).status).toBe(403);
    expect((await phone('POST', '/api/confirm', { json: { hash: 'a'.repeat(64) } })).status).toBe(
      403,
    );
  });
});

describe('the change log', () => {
  it('hands a change to the other devices, not back to its sender', async () => {
    await startLibrary(pc, 'E1');
    expect((await phone('POST', '/api/push?epoch=E1&cursor=0', { body: '["a"]' })).status).toBe(
      200,
    );
    const forPc = await pull(pc, 'E1', 0);
    expect(forPc.changes.map((c) => c.body)).toEqual(['["a"]']);
    const forPhone = await pull(phone, 'E1', 0);
    expect(forPhone.changes).toEqual([]);
    expect(forPhone.cursor).toBe(forPc.cursor);
  });

  it('refuses a push from a device that is behind', async () => {
    await startLibrary(pc, 'E1');
    await phone('POST', '/api/push?epoch=E1&cursor=0', { body: '["a"]' });
    expect((await pc('POST', '/api/push?epoch=E1&cursor=0', { body: '["b"]' })).status).toBe(409);
    const { cursor } = await pull(pc, 'E1', 0);
    expect(
      (await pc('POST', `/api/push?epoch=E1&cursor=${cursor}`, { body: '["b"]' })).status,
    ).toBe(200);
  });

  it('sends a long log in pages', async () => {
    await startLibrary(pc, 'E1');
    for (let i = 0; i < 120; i++)
      await env.DB.prepare(
        "INSERT INTO changes (epoch, device, body, created_at) VALUES ('E1', 'x', ?, 0)",
      )
        .bind(`[${i}]`)
        .run();
    const first = await pull(phone, 'E1', 0);
    expect(first.more).toBe(true);
    const second = await pull(phone, 'E1', first.cursor);
    expect(second.more).toBe(false);
    expect([...first.changes, ...second.changes].map((c) => c.body)).toEqual(
      Array.from({ length: 120 }, (_, i) => `[${i}]`),
    );
  });

  it('starts over with a new library', async () => {
    await startLibrary(pc, 'E1');
    await pc('POST', '/api/push?epoch=E1&cursor=0', { body: '["a"]' });
    await startLibrary(pc, 'E2');
    expect((await pull(phone, 'E1', 1)).status).toBe('new_library');
    expect((await pull(phone, 'E2', 0)).changes).toEqual([]);
    expect((await phone('POST', '/api/push?epoch=E1&cursor=9', { body: '["b"]' })).status).toBe(
      409,
    );
    const snapshot = await phone('GET', '/api/snapshot');
    expect(snapshot.headers.get('X-Epoch')).toBe('E2');
    expect(await snapshot.text()).toBe('snapshot of E2');
    expect(await env.FILES.head('s/E1')).toBeNull();
  });

  it('forgets only old entries that the snapshot holds', async () => {
    await startLibrary(pc, 'E1');
    await phone('POST', '/api/push?epoch=E1&cursor=0', { body: '["a"]' });
    const { cursor } = await pull(pc, 'E1', 0);
    await env.DB.prepare('UPDATE changes SET created_at = 1').run();
    await cleanUp(env, Date.now());
    expect((await pull(pc, 'E1', 0)).changes).toHaveLength(1);
    await put(pc, 's/E1-2', new TextEncoder().encode('newer'));
    await pc('POST', '/api/snapshot', { json: { key: 's/E1-2', epoch: 'E1', seq: cursor } });
    expect((await pull(phone, 'E1', 0)).status).toBe('too_old');
    expect((await pull(pc, 'E1', cursor)).status).toBe('ok');
  });
});

describe('files', () => {
  it('deletes an original only when the PC confirms it and the lighter copy is there', async () => {
    await startLibrary(pc, 'E1');
    const bytes = randomBytes(2000);
    const hash = sha(bytes);
    expect((await put(phone, `o/${hash}`, bytes)).status).toBe(200);
    expect((await pull(pc, 'E1', 0)).pickups.map((p) => p.hash)).toEqual([hash]);

    expect((await pc('POST', '/api/confirm', { json: { hash } })).status).toBe(409);
    await pc('POST', '/api/files/delete', { json: { keys: [`o/${hash}`] } });
    expect(await env.FILES.head(`o/${hash}`)).not.toBeNull();

    await put(phone, `l/${hash}`, randomBytes(100));
    expect((await pc('POST', '/api/confirm', { json: { hash } })).status).toBe(200);
    expect(await env.FILES.head(`o/${hash}`)).toBeNull();
    const { states } = await data<{ states: Record<string, string> }>(
      await phone('POST', '/api/files/state', { json: { keys: [`o/${hash}`] } }),
    );
    expect(states[`o/${hash}`]).toBe('done');
    const after = await pull(pc, 'E1', 0);
    expect(after.pickups).toEqual([]);
    expect(after.storage.used).toBe(100 + 'snapshot of E1'.length);
  });

  it('never deletes a waiting original because of its age', async () => {
    const bytes = randomBytes(50);
    await put(phone, `o/${sha(bytes)}`, bytes);
    await env.DB.prepare('UPDATE files SET created_at = 1').run();
    await cleanUp(env, Date.now());
    expect(await env.FILES.head(`o/${sha(bytes)}`)).not.toBeNull();
  });

  it('refuses a file whose contents do not match its hash', async () => {
    const bytes = randomBytes(50);
    const wrong = await phone('PUT', `/api/files/o/${sha(bytes)}`, {
      body: randomBytes(50),
      headers: { 'X-Size': '50', 'X-Sha256': sha(bytes) },
    });
    expect(wrong.status).toBe(400);
    expect(await env.FILES.head(`o/${sha(bytes)}`)).toBeNull();
    const { used } = await data<{ used: number }>(await pc('GET', '/api/storage'));
    expect(used).toBe(0);
  });

  it('uploads a big file in parts, picks it up again, and serves ranges', async () => {
    const bytes = randomBytes(PART_SIZE + 1000);
    const hash = sha(bytes);
    const start = { key: `o/${hash}`, size: bytes.length, type: 'video/mp4' };
    const { uploadId } = await data<{ uploadId: string }>(
      await phone('POST', '/api/uploads', { json: start }),
    );
    const parts: { part: number; etag: string }[] = [];
    for (const [i, chunk] of [bytes.subarray(0, PART_SIZE), bytes.subarray(PART_SIZE)].entries()) {
      const query = `key=o/${hash}&uploadId=${encodeURIComponent(uploadId)}&part=${i + 1}`;
      const response = await phone('PUT', `/api/uploads?${query}`, { body: chunk });
      expect(response.status).toBe(200);
      parts.push(await data(response));
    }
    const finish = { key: `o/${hash}`, uploadId, parts };
    expect((await phone('POST', '/api/uploads/complete', { json: finish })).status).toBe(200);
    // The answer got lost and the phone asks again.
    expect((await phone('POST', '/api/uploads/complete', { json: finish })).status).toBe(200);
    expect(await data(await phone('POST', '/api/uploads', { json: start }))).toEqual({
      state: 'ready',
    });

    const whole = new Uint8Array(await (await pc('GET', `/api/originals/${hash}`)).arrayBuffer());
    expect(sha(whole)).toBe(hash);
    const range = await phone('GET', `/_media/${hash}.mp4`, { headers: { Range: 'bytes=10-19' } });
    expect(range.status).toBe(206);
    expect(range.headers.get('Content-Range')).toBe(`bytes 10-19/${bytes.length}`);
    expect(Buffer.from(await range.arrayBuffer())).toEqual(bytes.subarray(10, 20));
    expect(range.headers.get('Content-Security-Policy')).toContain('sandbox');
  }, 30_000);

  it('stops before 10 GB and says so', async () => {
    await env.DB.prepare('UPDATE state SET used = ?')
      .bind(STORAGE.stop - 100)
      .run();
    const bytes = randomBytes(101);
    expect((await put(phone, `o/${sha(bytes)}`, bytes)).status).toBe(507);
    const small = randomBytes(100);
    expect((await put(phone, `o/${sha(small)}`, small)).status).toBe(200);
  });

  it('brings back an original for a day when a phone asks for it', async () => {
    await startLibrary(pc, 'E1');
    const bytes = randomBytes(60);
    const hash = sha(bytes);
    // It had been picked up before.
    await put(phone, `o/${hash}`, bytes);
    await put(phone, `l/${hash}`, bytes);
    await pc('POST', '/api/confirm', { json: { hash } });

    expect(await data(await phone('POST', '/api/requests', { json: { hash } }))).toEqual({
      state: 'waiting',
    });
    expect((await pull(pc, 'E1', 0)).requests).toEqual([hash]);
    expect(await data(await put(pc, `o/${hash}`, bytes))).toEqual({ state: 'ready' });
    const after = await pull(pc, 'E1', 0);
    expect(after.requests).toEqual([]);
    expect(after.pickups).toEqual([]);
    expect(await data(await phone('POST', '/api/requests', { json: { hash } }))).toEqual({
      state: 'ready',
    });
    await env.DB.prepare('UPDATE files SET expires_at = 1 WHERE expires_at IS NOT NULL').run();
    await cleanUp(env, Date.now());
    expect(await env.FILES.head(`o/${hash}`)).toBeNull();
    expect(await env.FILES.head(`l/${hash}`)).not.toBeNull();
  });

  it('serves the newest preview until the right version arrives', async () => {
    const id = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    await put(pc, `t/${id}/1-t512`, new TextEncoder().encode('one'));
    const old = await phone('GET', `/_thumb/${id}/t512?v=2`);
    expect(await old.text()).toBe('one');
    expect(old.headers.get('Cache-Control')).toBe('no-store');
    await put(pc, `t/${id}/2-t512`, new TextEncoder().encode('two'));
    const fresh = await phone('GET', `/_thumb/${id}/t512?v=2`);
    expect(await fresh.text()).toBe('two');
    expect(fresh.headers.get('Cache-Control')).toContain('immutable');
  });
});

describe('the Shortcut inbox', () => {
  it('finds the link in whatever shape an app shares it', async () => {
    const pc = await connectPc();
    const { token } = await data<{ token: string }>(await pc('POST', '/api/shortcut'));
    const shortcut = caller({ Authorization: `Bearer ${token}` });
    const reel = 'https://www.instagram.com/reel/abc/?igsh=1&x=2';
    const shapes: [body: string, headers: Record<string, string>, text: string | null][] = [
      [reel, { 'Content-Type': 'text/plain' }, reel],
      [reel, {}, reel],
      [
        `<?xml version="1.0"?><!DOCTYPE plist PUBLIC "x" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist><dict><key>URL</key><string>${reel.replace('&', '&amp;')}</string></dict></plist>`,
        { 'Content-Type': 'application/octet-stream' },
        reel,
      ],
      [
        `bplist00\u0001SURL_\u0010.${reel}\b\u000b`,
        { 'Content-Type': 'application/x-plist' },
        reel,
      ],
      [
        '<!DOCTYPE html><html><head><link rel="canonical" href="https://a.test/post"></head></html>',
        { 'Content-Type': 'text/html' },
        'https://a.test/post',
      ],
      ['anything', { 'Content-Type': 'text/html', 'X-Link': reel }, reel],
      ['\u0000\u0001', { 'Content-Type': 'application/zip' }, null],
      ['', { 'Content-Type': 'text/plain' }, null],
    ];
    for (const [body, headers, text] of shapes) {
      await env.DB.prepare('DELETE FROM inbox').run();
      const response = await shortcut('POST', '/api/inbox', { body, headers });
      expect(response.status, body).toBe(text ? 200 : 415);
      const row = await env.DB.prepare('SELECT text FROM inbox').first<{ text: string }>();
      expect(row?.text ?? null, body).toBe(text);
    }
    // A picture is a picture, whatever else is said about it.
    const picture = { 'Content-Type': 'image/png', 'Content-Length': '3', 'X-Link': 'IMG_1.png' };
    await env.DB.prepare('DELETE FROM inbox').run();
    await shortcut('POST', '/api/inbox', { body: 'png', headers: picture });
    expect(await env.DB.prepare('SELECT type, text FROM inbox').first()).toEqual({
      type: 'image/png',
      text: null,
    });
  });

  it('takes a link behind its own address, with nothing else to fill in', async () => {
    const pc = await connectPc();
    const { token } = await data<{ token: string }>(await pc('POST', '/api/shortcut'));
    const nobody = caller({});
    const reel = 'https://www.instagram.com/reel/abc/?igsh=1&x=2';
    const search = 'https://www.pinterest.com/search/pins/?q=swiss%20poster';
    const cases: [added: string, text: string | null][] = [
      [reel, reel],
      [encodeURIComponent(reel), reel],
      [search, search],
      [`${reel}\n`, reel],
      [`${reel}%0Ahttps://b.test/`, reel],
      [`Regarde ça ${reel} sur Instagram`, reel],
      [encodeURIComponent(`Regarde ça ${reel} sur Instagram`), reel],
      ['', null],
      ['IMG_0381.png', null],
      ['100%', null],
    ];
    for (const [added, text] of cases) {
      await env.DB.prepare('DELETE FROM inbox').run();
      const response = await nobody('GET', `/api/send/${token}?${added}`);
      expect(response.status, added).toBe(text ? 200 : 400);
      const row = await env.DB.prepare('SELECT text FROM inbox').first<{ text: string }>();
      expect(row?.text ?? null, added).toBe(text);
    }
    // With the method set to POST, pictures come along too.
    const headers = { 'Content-Type': 'image/png', 'Content-Length': '3' };
    await nobody('POST', `/api/send/${token}?IMG_0381.png`, { body: 'png', headers });
    expect(await env.DB.prepare('SELECT type FROM inbox').first()).toEqual({ type: 'image/png' });
  });

  it('refuses a wrong key, a device that is not a Shortcut, and one that was signed out', async () => {
    const nobody = caller({});
    const link = '?https://a.test/';
    expect((await nobody('GET', `/api/send/${'0'.repeat(64)}${link}`)).status).toBe(401);
    const setup = await anyone('POST', '/api/setup', { json: { key: SETUP_KEY, name: 'PC' } });
    const { token: pcKey } = await data<{ token: string }>(setup);
    expect((await nobody('GET', `/api/send/${pcKey}${link}`)).status).toBe(403);
    const pc = caller({ Authorization: `Bearer ${pcKey}` });
    const made = await data<{ id: string; token: string }>(await pc('POST', '/api/shortcut'));
    await pc('DELETE', `/api/devices/${made.id}`);
    expect((await nobody('GET', `/api/send/${made.token}${link}`)).status).toBe(401);
  });

  it('is claimed by one device and gone when that device is done', async () => {
    const { token } = await data<{ token: string }>(await phone('POST', '/api/shortcut'));
    const shortcut = caller({ Authorization: `Bearer ${token}` });
    const bytes = randomBytes(300);
    const sent = await shortcut('POST', '/api/inbox', {
      body: bytes,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': '300',
        'X-Name': encodeURIComponent('Afiș.png'),
      },
    });
    expect(sent.status).toBe(200);
    const row = await env.DB.prepare('SELECT id FROM inbox').first<{ id: string }>();
    const id = row?.id;
    expect(await data(await pc('POST', `/api/inbox/${id}/claim`))).toMatchObject({
      name: 'Afiș.png',
      type: 'image/png',
      size: 300,
    });
    expect((await phone('POST', `/api/inbox/${id}/claim`)).status).toBe(409);
    const file = await pc('GET', `/api/inbox/${id}/file`);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
    await phone('DELETE', `/api/inbox/${id}`);
    expect(await env.FILES.head(`i/${id}`)).not.toBeNull();
    await pc('DELETE', `/api/inbox/${id}`);
    expect(await env.FILES.head(`i/${id}`)).toBeNull();
  });
});

describe('wiping', () => {
  it('waits for originals to reach the PC, then empties everything', async () => {
    await startLibrary(pc, 'E1');
    const bytes = randomBytes(40);
    const hash = sha(bytes);
    await put(phone, `o/${hash}`, bytes);
    expect((await pc('POST', '/api/wipe')).status).toBe(409);
    await pc('POST', '/api/confirm', { json: { hash, noLight: true } });
    expect(await data(await pc('POST', '/api/wipe'))).toEqual({ more: false });
    expect((await env.FILES.list()).objects).toEqual([]);
    expect((await phone('GET', '/api/sync?epoch=E1&cursor=0')).status).toBe(401);
  });
});
