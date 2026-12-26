// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FileSource, ImportResult, Platform, SyncBackend } from '@/platform/types';
import { FakeDevice, FakeLog } from '@/test/syncDevices';
import { bytesSource } from '@/sync/files';
import { installGate } from '@/sync/gate';
import { SyncEngine } from '@/sync/engine';
import type { LightResult } from '@/sync/light';
import { SyncError } from '@/sync/api';
import { sharedPlaces } from '@/sync/claudePlaces';
import type { ClaudeOp } from '@/sync/claudeTypes';
import { addOp, allPlaces } from '../src/claude/store';
import { ORIGIN, requestVia, SETUP_KEY, startLocalWorker, type LocalWorker } from './localWorker';

/** Whole devices (the real sync engine, the real database) against the real Worker. */

let local: LocalWorker;
beforeAll(async () => {
  local = await startLocalWorker();
});
afterAll(() => local.dispose());
beforeEach(() => local.reset());

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const id = (n: number): string => `01J${String(n).padStart(23, '0')}`;
const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

class Device {
  files = new Map<string, Uint8Array<ArrayBuffer>>();
  cache = new Map<string, Uint8Array<ArrayBuffer>>();
  sent: string[] = [];
  auth: Record<string, string> = {};
  num = 0;
  time = Date.now();
  /** Called before every request: tests make it throw to cut the line. */
  onRequest: (what: string) => void = () => undefined;
  light: (file: FileSource) => LightResult = (file) => ({
    kind: 'made',
    bytes: bytesOf(`light ${file.size}`),
    type: 'image/webp',
  });
  /** What it was told to do for Claude, and what it shares with it. */
  claude: ClaudeOp[] = [];
  whenClaude: () => Promise<void> = () => Promise.resolve();
  shared: string[] = [];
  platform!: Platform;
  engine!: SyncEngine;
  db!: Platform['db'];
  private inner!: FakeDevice;
  readonly role: 'pc' | 'web';
  constructor(role: 'pc' | 'web') {
    this.role = role;
  }

  async init(): Promise<this> {
    this.inner = await FakeDevice.create(1, new FakeLog());
    this.restart();
    return this;
  }

  /** As if the app was closed and opened again. */
  restart(): void {
    const call = requestVia(local, () => this.auth);
    const backend: SyncBackend = {
      role: this.role,
      status: () => Promise.resolve({ address: ORIGIN, num: this.num }),
      disconnect: () => Promise.resolve(),
      request: async (request) => {
        const what = `${request.method} ${request.path}`;
        this.onRequest(what);
        this.sent.push(what);
        return call(request);
      },
      source: (path) => {
        const bytes = this.files.get(path);
        return Promise.resolve(bytes ? bytesSource(bytes, 'image/jpeg') : null);
      },
      readCache: (key) => Promise.resolve(this.cache.get(key) ?? null),
      dropOriginal: (hash) => {
        for (const path of this.files.keys()) if (path.includes(hash)) this.files.delete(path);
        return Promise.resolve();
      },
      pickUp: async (hash, name): Promise<ImportResult> => {
        const response = await backend.request({ method: 'GET', path: `/api/originals/${hash}` });
        if (response.status !== 200) throw new Error('not there');
        expect(sha(response.body)).toBe(hash);
        const relPath = `media/${name}`;
        this.files.set(relPath, response.body);
        return { relPath, hash, size: response.body.length, mime: 'image/jpeg' };
      },
    };
    this.platform = installGate({
      db: this.inner.db,
      cache: {
        put: (key: string, bytes: Uint8Array<ArrayBuffer>) => {
          this.cache.set(key, bytes);
          return Promise.resolve();
        },
      },
      sync: backend,
    } as unknown as Platform);
    this.db = this.platform.db;
    this.engine = new SyncEngine(this.platform, backend, {
      makeLight: (file) => Promise.resolve(this.light(file)),
      onPickedUp: () => Promise.resolve(),
      onOrphan: async (pickup, relPath) => this.addItem(900, relPath, pickup.hash),
      onThumbs: () => Promise.resolve(),
      onMerged: () => Promise.resolve(),
      onReplaced: () => Promise.resolve(),
      addText: async (text) => this.note(800, text),
      addFile: async (bytes, name) => this.addFile(801, name ?? 'x.jpg', bytes),
      doForClaude: (op) => {
        this.claude.push(op);
        return this.whenClaude();
      },
      onClaudeDone: () => undefined,
      sharedWithClaude: () => sharedPlaces(this.db, this.shared),
      now: () => this.time,
    });
  }

  async sync(): Promise<void> {
    this.time += 24 * 60 * 60_000; // past every retry delay
    await this.engine.once(this.num);
  }
  async library(): Promise<void> {
    await this.db.execute(
      "INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?, 'library', 'Library', '', '')",
      [id(1)],
    );
  }
  async note(n: number, title: string): Promise<void> {
    await this.db.execute(
      "INSERT INTO items (id, kind, title, status, created_at, updated_at) VALUES (?, 'note', ?, 'ok', '', '')",
      [id(n), title],
    );
  }
  async addItem(n: number, path: string, hash: string): Promise<void> {
    await this.db.execute(
      `INSERT INTO items (id, kind, title, status, file_path, file_name, file_hash, file_size, mime,
         thumb_v, created_at, updated_at) VALUES (?, 'image', ?, 'ok', ?, ?, ?, 1, 'image/jpeg', 1, '', '')`,
      [id(n), `Item ${n}`, path, `file${n}.jpg`, hash],
    );
    this.cache.set(`t512/${id(n)}`, bytesOf(`thumb ${n} by ${this.role}`));
  }
  async addFile(n: number, _name: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const hash = sha(bytes);
    const path = this.role === 'web' ? `cloud/${hash}.jpg` : `media/file${n}.jpg`;
    this.files.set(path, bytes);
    await this.addItem(n, path, hash);
    return hash;
  }
  async notebook(n: number, page: number): Promise<void> {
    await this.db.batch([
      {
        sql: "INSERT INTO notebooks (id, name, created_at, updated_at) VALUES (?, 'Lessons', '', '')",
        params: [id(n)],
      },
      { sql: 'UPDATE items SET notebook_id = ? WHERE id = ?', params: [id(n), id(page)] },
    ]);
  }
  /** As if an app without notebooks had skipped this one, and was updated just now. */
  async skipped(notebook: number): Promise<void> {
    const db = this.inner.db;
    const pages = await db.select('SELECT id FROM items WHERE notebook_id = ?', [id(notebook)]);
    await db.execute('UPDATE sync_state SET capture = 0');
    await db.execute('DELETE FROM notebooks WHERE id = ?', [id(notebook)]);
    await db.execute('DELETE FROM sync_fields WHERE pk = ?', [id(notebook)]);
    for (const page of pages)
      await db.execute("DELETE FROM sync_fields WHERE pk = ? AND field = 'notebook_id'", [page.id]);
    await db.execute('UPDATE sync_state SET capture = 1');
    await db.execute("DELETE FROM meta WHERE key = 'sync_read_with'");
    this.restart();
  }
  async titles(): Promise<string[]> {
    const rows = await this.db.select('SELECT title FROM items ORDER BY id');
    return rows.map((r) => String(r.title));
  }
  dump(): Promise<string> {
    return this.inner.dump();
  }
}

async function newPc(): Promise<Device> {
  const pc = await new Device('pc').init();
  await connect(pc);
  await pc.library();
  return pc;
}
async function connect(pc: Device): Promise<void> {
  const response = await local.fetch('/api/setup', {
    method: 'POST',
    body: JSON.stringify({ key: SETUP_KEY, name: 'PC' }),
  });
  const { token, num } = (await response.json()) as { token: string; num: number };
  pc.auth = { Authorization: `Bearer ${token}` };
  pc.num = num;
}
async function newPhone(pc: Device): Promise<Device> {
  const { code } = await pc.engine.api.pairCode();
  const response = await local.fetch('/api/pair', {
    method: 'POST',
    headers: { Origin: ORIGIN },
    body: JSON.stringify({ code, name: 'iPhone', kind: 'phone' }),
  });
  const phone = await new Device('web').init();
  phone.auth = {
    Cookie: (response.headers.get('Set-Cookie') ?? '').split(';')[0],
    Origin: ORIGIN,
  };
  phone.num = ((await response.json()) as { num: number }).num;
  return phone;
}

const keys = async (): Promise<string[]> =>
  (await local.env.FILES.list()).objects
    .map((o) => o.key)
    .filter((k) => !k.startsWith('s/'))
    .sort();

describe('a library on several devices', () => {
  it('starts on the PC and arrives on a phone, with previews and lighter copies', async () => {
    const pc = await newPc();
    const hash = await pc.addFile(10, 'a.jpg', bytesOf('the original'));
    await pc.note(11, 'A note');
    await pc.sync();
    expect(await keys()).toEqual([`l/${hash}`, `t/${id(10)}/1-t512`]);

    const phone = await newPhone(pc);
    await phone.sync();
    expect(await phone.dump()).toBe(await pc.dump());
    const [item] = await phone.db.select('SELECT file_path FROM items WHERE id = ?', [id(10)]);
    expect(item.file_path).toBe(`cloud/${hash}.jpg`);
    phone.sent = [];
    await phone.sync();
    expect(phone.sent).toHaveLength(1); // nothing to do: a single question
  });

  it('brings a photo from the phone to the PC and only then lets go of the original', async () => {
    const pc = await newPc();
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();
    const original = bytesOf('a photo taken on the phone');
    const hash = await phone.addFile(20, 'photo.jpg', original);
    await phone.sync();
    expect(await keys()).toEqual([`l/${hash}`, `o/${hash}`, `t/${id(20)}/1-t512`]);
    expect(phone.files.size).toBe(1);

    await pc.sync();
    expect([...pc.files.values()]).toEqual([original]);
    expect(await keys()).toEqual([`l/${hash}`, `t/${id(20)}/1-t512`]);
    expect(new TextDecoder().decode(pc.cache.get(`t512/${id(20)}`))).toBe('thumb 20 by web');
    expect(phone.files.size).toBe(1); // until the phone hears about it

    await phone.sync();
    expect(phone.files.size).toBe(0);
    expect(await phone.dump()).toBe(await pc.dump());
  });

  it('never loses an original, wherever the line is cut', async () => {
    const original = bytesOf('the only copy of this photo');
    for (let cut = 1; cut < 60; cut++) {
      await local.reset();
      const pc = await newPc();
      await pc.sync();
      const phone = await newPhone(pc);
      await phone.sync();
      const hash = await phone.addFile(20, 'photo.jpg', original);

      let left = cut;
      const unplug = (): void => {
        if (--left === 0) throw new SyncError('offline');
      };
      let wasCut = false;
      for (const device of [phone, pc, phone]) {
        device.onRequest = unplug;
        try {
          await device.sync();
        } catch {
          wasCut = true;
          device.restart();
        }
        device.onRequest = () => undefined;
        const online = (await keys()).includes(`o/${hash}`);
        const held = [...phone.files.values(), ...pc.files.values()].some((f) => sha(f) === hash);
        expect(held || online, `cut at request ${cut}`).toBe(true);
        if (phone.files.size === 0) expect(pc.files.size).toBe(1);
      }
      for (const device of [phone, pc, phone, pc]) await device.sync();
      expect(pc.files.size, `cut at request ${cut}`).toBe(1);
      expect(phone.files.size, `cut at request ${cut}`).toBe(0);
      expect(await keys()).toEqual([`l/${hash}`, `t/${id(20)}/1-t512`]);
      expect(await phone.dump()).toBe(await pc.dump());
      if (!wasCut) return;
    }
    throw new Error('the round never ended');
  }, 120_000);

  it('goes on with a big upload where it stopped', async () => {
    const pc = await newPc();
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();
    const big = new Uint8Array(new ArrayBuffer(17 * 1024 * 1024)).fill(7); // three parts
    const hash = await phone.addFile(20, 'video.mp4', big);
    phone.onRequest = (what) => {
      if (what.includes('part=3')) throw new SyncError('offline');
    };
    await expect(phone.sync()).rejects.toThrow('offline');
    phone.restart();
    phone.onRequest = () => undefined;
    phone.sent = [];
    await phone.sync();
    expect(phone.sent.filter((s) => s.includes('part=')).length).toBe(1);
    await pc.sync();
    expect([...pc.files.values()].map(sha)).toEqual([hash]);
  }, 30_000);

  it('sends the full original when a phone asks for it', async () => {
    const pc = await newPc();
    const hash = await pc.addFile(10, 'a.jpg', bytesOf('the original'));
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();
    expect((await phone.engine.api.requestOriginal(hash)).state).toBe('waiting');
    await pc.sync();
    expect((await phone.engine.api.requestOriginal(hash)).state).toBe('ready');
    pc.files.clear();
    await local.env.FILES.delete(`o/${hash}`);
    await local.env.DB.prepare('DELETE FROM files WHERE key = ?').bind(`o/${hash}`).run();
    await phone.engine.api.requestOriginal(hash);
    await pc.sync();
    expect((await phone.engine.api.requestOriginal(hash)).state).toBe('failed');
  });

  it('starts again when the PC restores a backup, and keeps what the phone had not sent', async () => {
    const pc = await newPc();
    await pc.note(11, 'Old note');
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();
    await phone.note(12, 'Written offline');
    await phone.db.execute("UPDATE items SET title = 'Changed offline' WHERE id = ?", [id(11)]);

    const restored = await new Device('pc').init();
    await connect(restored);
    await restored.library();
    await restored.note(11, 'Old note');
    await restored.note(13, 'Only in the backup');
    await restored.sync();
    await phone.sync();
    await restored.sync();
    expect(await restored.titles()).toEqual([
      'Changed offline',
      'Written offline',
      'Only in the backup',
    ]);
    expect(await phone.dump()).toBe(await restored.dump());
  });

  it('reads what an older version of the app skipped, once it is updated', async () => {
    const pc = await newPc();
    await pc.note(11, 'Lesson 1');
    await pc.note(12, 'Lesson 2');
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();

    // The PC is updated first…
    await pc.notebook(21, 11);
    await pc.sync();
    await phone.sync();
    await phone.skipped(21);
    await phone.db.execute("UPDATE items SET title = 'Changed on the way' WHERE id = ?", [id(12)]);
    await phone.sync();
    await pc.sync();
    expect(await phone.dump()).toBe(await pc.dump());
    expect(await phone.dump()).toContain('Lessons');
    expect(await pc.titles()).toEqual(['Lesson 1', 'Changed on the way']);

    // …or the phone.
    await phone.notebook(22, 12);
    await phone.sync();
    await pc.sync();
    const before = await phone.dump();
    await pc.skipped(22);
    await pc.sync();
    await phone.sync();
    expect(await pc.dump()).toBe(before);
    expect(await phone.dump()).toBe(before);
  });

  it('removes what is no longer needed online, and puts back what went missing', async () => {
    const pc = await newPc();
    const gone = await pc.addFile(10, 'a.jpg', bytesOf('first'));
    const kept = await pc.addFile(11, 'b.jpg', bytesOf('second'));
    await pc.sync();
    await pc.db.execute('DELETE FROM items WHERE id = ?', [id(10)]);
    await local.env.FILES.delete(`l/${kept}`);
    await local.env.DB.prepare('DELETE FROM files WHERE key = ?').bind(`l/${kept}`).run();
    await pc.sync();
    await pc.sync();
    expect(await keys()).toEqual([`l/${kept}`, `t/${id(11)}/1-t512`]);
    expect(await keys()).not.toContain(`l/${gone}`);
  });

  it('turns what the Shortcut sends into items, once', async () => {
    const pc = await newPc();
    await pc.sync();
    const { token } = await pc.engine.api.shortcutKey();
    await local.fetch('/api/inbox', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Look at this' }),
    });
    await pc.sync();
    await pc.sync();
    expect(await pc.titles()).toEqual(['Look at this']);
  });
});

describe('Claude', () => {
  /** As if the owner had let it in. */
  const letIn = (): Promise<unknown> =>
    local.env.DB.prepare(
      "INSERT INTO claude_tokens (hash, kind, created_at, expires_at) VALUES ('x', 'refresh', 0, ?)",
    )
      .bind(Date.now() + 1e9)
      .run();
  const send = (op: ClaudeOp): Promise<void> => addOp(local.env, op, [], Date.now());
  const tag = (name: string): ClaudeOp => ({ type: 'tags', itemIds: [], tags: [name] });
  const seen = async () => (await allPlaces(local.env)).map((p) => [p.name, p.pages?.length]);

  it('can read what is shared while it is connected, and nothing after', async () => {
    const pc = await newPc();
    await pc.note(11, 'A page');
    await pc.notebook(12, 11);
    pc.shared = [id(12), id(99)];
    await pc.sync();
    expect(await seen()).toEqual([]);
    await letIn();
    await pc.sync();
    expect(await seen()).toEqual([['Lessons', 1]]);

    // Every device makes the same copy, so they don't take turns replacing it.
    const phone = await newPhone(pc);
    phone.shared = pc.shared;
    await phone.sync();
    await phone.sync();
    expect(phone.sent.filter((s) => s.includes('/places/'))).toEqual([]);

    pc.shared = [];
    await pc.sync();
    expect(await seen()).toEqual([]);
  });

  it('has its work done once and in order, by one device', async () => {
    const pc = await newPc();
    await pc.sync();
    const phone = await newPhone(pc);
    await phone.sync();
    for (const name of ['a', 'b', 'c']) await send(tag(name));
    phone.whenClaude = () =>
      phone.claude.length > 1 ? Promise.reject(new Error('no')) : Promise.resolve();
    await phone.sync();
    await pc.sync();
    expect(pc.claude).toEqual([]); // the phone is still busy with it
    phone.whenClaude = () => Promise.resolve();
    await phone.sync();
    expect(phone.claude).toEqual(['a', 'b', 'b', 'c'].map(tag));
    await pc.sync();
    expect(pc.claude).toEqual([]);
  });

  it('gives up something impossible instead of waiting for it forever', async () => {
    const pc = await newPc();
    await pc.sync();
    await send(tag('impossible'));
    pc.whenClaude = () => Promise.reject(new Error('no'));
    for (let i = 0; i < 5; i++) await pc.sync();
    pc.whenClaude = () => Promise.resolve();
    await send(tag('fine'));
    await pc.sync();
    expect(pc.claude.at(-1)).toEqual(tag('fine'));
  });
});
