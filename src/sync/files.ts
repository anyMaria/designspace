import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { DbRow, FileSource, Platform, SyncBackend } from '@/platform/types';
import { extensionOf } from '@/lib/fileKinds';
import { logger } from '@/lib/logger';
import { SyncError, type Pickup, type PullResponse, type SyncApi } from './api';
import { gateOf } from './gate';
import { noteOwnFiles } from './local';
import { isRemotePath } from './paths';
import type { LightKind, LightRequest, LightResult } from './light';

/** Moving files between the devices and Cloudflare, one at a time and in steps that can stop
 * anywhere and be picked up again. The order is what keeps an original safe:
 *  1. a phone keeps its original until the PC has confirmed it;
 *  2. the PC confirms only after the whole file is in the library folder and its SHA-256 matches;
 *  3. only then does the Worker let go of it, and after that the phone. */

export interface FilesHooks {
  makeLight(file: FileSource, request: LightRequest): Promise<LightResult>;
  /** The file of these items is in the library now (PC). */
  onPickedUp(hash: string, itemIds: string[]): Promise<void>;
  /** An original that belongs to no item: it becomes one (PC). */
  onOrphan(pickup: Pickup, relPath: string): Promise<void>;
  /** A preview made elsewhere has arrived (PC). */
  onThumbs(itemId: string): Promise<void>;
  onProgress(what: { left: number; storageFull: boolean }): void;
  now(): number;
}

/** What is uploaded in one go; bigger files go in parts of the size the Worker asks for. */
const ONE_GO = 8 * 1024 * 1024;
/** Small enough to send as it is when no lighter copy can be made. */
const SMALL_VIDEO = 50 * 1024 * 1024;
const FIRST_RETRY = 30_000;
const LAST_RETRY = 6 * 60 * 60_000;
const RECONCILE_EVERY = 6 * 60 * 60_000;
const DAY = 24 * 60 * 60_000;
const THUMB_SIZES = ['t128', 't512', 'trow'] as const;
/** The Worker's answers that mean "not now", for every file alike. */
const STOPS = new Set(['offline', 'not_paired', 'storage_full']);

interface FileRow extends DbRow {
  hash: string;
  original: string;
  light: string;
  upload: string | null;
  tries: number;
}

interface FileOwner {
  itemId: string;
  kind: LightKind;
  path: string | null;
  name: string;
  type: string;
  width: number | null;
  height: number | null;
}

interface PartialUpload {
  key: string;
  uploadId: string;
  partSize: number;
  parts: { part: number; etag: string }[];
}

function isStop(err: unknown): boolean {
  return err instanceof SyncError && (STOPS.has(err.code) || err.code.startsWith('http_5'));
}

export class FilesSync {
  private platform: Platform;
  private backend: SyncBackend;
  private api: SyncApi;
  private hooks: FilesHooks;
  private db: Platform['db'];
  private lastReconcile = 0;
  private storageFull = false;
  /** Pickups and requests that failed: not again until then. */
  private notBefore = new Map<string, { at: number; tries: number }>();

  constructor(platform: Platform, backend: SyncBackend, api: SyncApi, hooks: FilesHooks) {
    this.platform = platform;
    this.backend = backend;
    this.api = api;
    this.hooks = hooks;
    this.db = gateOf(platform).quiet;
  }

  /** Something was deleted for good: tidy up Cloudflare with the next round. */
  reconcileSoon(): void {
    this.lastReconcile = 0;
  }

  /** One round. `keepGoing` is asked between files, so new changes don't wait for a big upload.
   * Returns true when there is more to do right away. */
  async run(pulled: PullResponse, keepGoing: () => boolean): Promise<boolean> {
    this.storageFull = false;
    await noteOwnFiles(this.db, this.backend.role);
    if (this.backend.role === 'pc') {
      if (await this.downloadThumbs(keepGoing)) return true;
      for (const pickup of pulled.pickups) {
        if (!keepGoing()) return true;
        await this.guarded(`pickup ${pickup.hash}`, () => this.pickUp(pickup));
      }
      for (const hash of pulled.requests) {
        if (!keepGoing()) return true;
        await this.guarded(`request ${hash}`, () => this.sendRequested(hash));
      }
    }
    if (await this.uploadThumbs(keepGoing)) return true;
    if (await this.processFiles(keepGoing)) return true;
    if (this.backend.role === 'pc' && this.hooks.now() - this.lastReconcile > RECONCILE_EVERY) {
      await this.reconcile();
      this.lastReconcile = this.hooks.now();
    }
    await this.report();
    return false;
  }

  private async report(): Promise<void> {
    const [row] = await this.db.select<DbRow>(
      "SELECT COUNT(*) AS n FROM cloud_files WHERE original = 'queued'",
    );
    this.hooks.onProgress({ left: Number(row?.n ?? 0), storageFull: this.storageFull });
  }

  /** One failure doesn't hold up the rest, unless it would happen to all of them. */
  private async guarded(what: string, work: () => Promise<void>): Promise<void> {
    const state = this.notBefore.get(what);
    if (state && state.at > this.hooks.now()) return;
    try {
      await work();
      this.notBefore.delete(what);
    } catch (err) {
      if (isStop(err)) {
        if (!(err instanceof SyncError && err.code === 'storage_full')) throw err;
        this.storageFull = true;
      }
      logger.warn(`Sync: ${what} failed`, err);
      const tries = (state?.tries ?? 0) + 1;
      this.notBefore.set(what, { at: this.hooks.now() + retryDelay(tries), tries });
    }
  }

  /** An item's file on this device; the library knows its type better than the file system. */
  private async local(owner: FileOwner | null): Promise<FileSource | null> {
    if (!owner?.path) return null;
    if (this.backend.role === 'pc' && isRemotePath(owner.path)) return null;
    const file = await this.backend.source(owner.path);
    return (
      file && {
        size: file.size,
        type: file.type || owner.type,
        slice: (start, end) => file.slice(start, end),
      }
    );
  }

  private async owner(hash: string): Promise<FileOwner | null> {
    const [row] = await this.db.select<DbRow>(
      `SELECT * FROM (
         SELECT id, kind, file_path, file_name, mime, width, height FROM items WHERE file_hash = ?1
         UNION ALL
         SELECT item_id, 'font', file_path, file_name, mime, NULL, NULL FROM font_files
          WHERE file_hash = ?1)
       ORDER BY file_path IS NULL, file_path LIKE 'cloud/%' LIMIT 1`,
      [hash],
    );
    if (!row) return null;
    return {
      itemId: String(row.id),
      kind: row.kind as LightKind,
      path: row.file_path as string | null,
      name: String(row.file_name ?? ''),
      type: String(row.mime ?? 'application/octet-stream'),
      width: row.width as number | null,
      height: row.height as number | null,
    };
  }

  // ------------------------------------------------------------------------------ Uploading

  /** Uploads a file unless it is there already. Returns where it is afterwards. */
  private async upload(
    key: string,
    file: FileSource,
    name: string | null,
    saved: PartialUpload | null = null,
    save: (upload: PartialUpload | null) => Promise<void> = () => Promise.resolve(),
  ): Promise<'ready' | 'done'> {
    if (file.size <= ONE_GO) {
      const bytes = await file.slice(0, file.size);
      const { state } = await this.api.putFile(key, bytes, file.type, bytesToHex(sha256(bytes)));
      return state === 'done' ? 'done' : 'ready';
    }
    let upload = saved?.key === key ? saved : null;
    if (!upload) {
      const started = await this.api.startUpload({ key, size: file.size, type: file.type, name });
      if (!started.uploadId || !started.partSize)
        return started.state === 'done' ? 'done' : 'ready';
      upload = { key, uploadId: started.uploadId, partSize: started.partSize, parts: [] };
      await save(upload);
    }
    try {
      const count = Math.ceil(file.size / upload.partSize);
      for (let part = upload.parts.length + 1; part <= count; part++) {
        const start = (part - 1) * upload.partSize;
        const bytes = await file.slice(start, Math.min(file.size, start + upload.partSize));
        upload.parts.push(await this.api.putPart(key, upload.uploadId, part, bytes));
        await save(upload);
      }
      await this.api.completeUpload(key, upload.uploadId, upload.parts);
    } catch (err) {
      // The Worker no longer knows this upload, or the parts don't add up: from the start next time.
      if (err instanceof SyncError && !isStop(err)) await save(null);
      throw err;
    }
    return 'ready';
  }

  async uploadSnapshot(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.upload(key, bytesSource(bytes, 'application/gzip'), null);
  }

  private async processFiles(keepGoing: () => boolean): Promise<boolean> {
    for (;;) {
      const rows = await this.db.select<FileRow>(
        `SELECT f.* FROM cloud_files f WHERE f.retry_at <= ?1
           AND (f.original = 'queued' OR f.light = 'todo')
           AND EXISTS (SELECT 1 FROM (
             SELECT file_hash, deleted_at, cloud_skip FROM items
             UNION ALL SELECT ff.file_hash, i.deleted_at, i.cloud_skip
               FROM font_files ff JOIN items i ON i.id = ff.item_id WHERE ff.deleted_at IS NULL) o
             WHERE o.file_hash = f.hash
               AND (f.original = 'queued' OR (o.deleted_at IS NULL AND o.cloud_skip = 0)))
         ORDER BY f.original = 'queued' DESC LIMIT 20`,
        [this.hooks.now()],
      );
      if (rows.length === 0) break;
      // Most files are online already after a reinstall or when two devices do the same work.
      const states = await this.api.fileStates(rows.map((r) => `l/${r.hash}`));
      for (const row of rows) {
        if (!keepGoing()) return true;
        await this.report();
        try {
          await this.processFile(row, states.has(`l/${row.hash}`));
        } catch (err) {
          if (err instanceof SyncError && err.code === 'storage_full') {
            this.storageFull = true;
            return false;
          }
          if (isStop(err)) throw err;
          logger.warn(`Sync: file ${row.hash} failed`, err);
          await this.db.execute(
            'UPDATE cloud_files SET tries = tries + 1, retry_at = ? WHERE hash = ?',
            [this.hooks.now() + retryDelay(row.tries + 1), row.hash],
          );
        }
      }
    }
    return this.askWhatArrived();
  }

  private async processFile(row: FileRow, lightOnline: boolean): Promise<void> {
    const owner = await this.owner(row.hash);
    const file = await this.local(owner);
    if (!owner || !file) {
      // Nothing left on this device to send.
      await this.db.execute(
        "UPDATE cloud_files SET original = 'safe', light = CASE light WHEN 'todo' THEN 'none' ELSE light END WHERE hash = ?",
        [row.hash],
      );
      return;
    }
    if (row.light === 'todo') await this.sendLight(row.hash, owner, file, lightOnline);
    if (row.original === 'queued') {
      const state = await this.upload(
        `o/${row.hash}`,
        file,
        owner.name || null,
        parseUpload(row.upload),
        async (upload) => {
          await this.db.execute('UPDATE cloud_files SET upload = ? WHERE hash = ?', [
            upload ? JSON.stringify(upload) : null,
            row.hash,
          ]);
        },
      );
      await this.db.execute(
        "UPDATE cloud_files SET original = 'sent', upload = NULL, tries = 0 WHERE hash = ?",
        [row.hash],
      );
      if (state === 'done') await this.letGo(row.hash);
    }
  }

  /** Puts the lighter copy online. Returns whether it is there. */
  private async sendLight(
    hash: string,
    owner: FileOwner,
    file: FileSource,
    online: boolean,
  ): Promise<boolean> {
    let state = 'online';
    if (!online) {
      let light = await this.hooks.makeLight(file, {
        kind: owner.kind,
        fileName: owner.name,
        width: owner.width,
        height: owner.height,
      });
      // A video this PC can't convert may still play on the phone that filmed it.
      const small = file.size <= SMALL_VIDEO && this.backend.role === 'pc';
      if (light.kind === 'none' && owner.kind === 'video' && small) light = { kind: 'original' };
      if (light.kind === 'none') {
        logger.info(`Sync: no lighter copy of ${hash}: ${light.reason}`);
        // A phone leaves it to the PC, which may be able to.
        state = this.backend.role === 'pc' ? 'none' : 'online';
      } else if (light.kind === 'made') {
        await this.backend.putLight?.(hash, light.bytes, light.type);
        await this.upload(`l/${hash}`, bytesSource(light.bytes, light.type), null);
      } else if (this.backend.role === 'pc') {
        await this.upload(`l/${hash}`, file, null);
      }
      // From a phone an original that is its own lighter copy goes up once; the PC sees to the rest.
    }
    await this.db.execute(
      `INSERT INTO cloud_files (hash, original, light) VALUES (?1, 'safe', ?2)
       ON CONFLICT (hash) DO UPDATE SET light = excluded.light`,
      [hash, state],
    );
    return state === 'online';
  }

  /** Phone: which of the originals that were sent has the PC picked up? */
  private async askWhatArrived(): Promise<boolean> {
    if (this.backend.role !== 'web') return false;
    const rows = await this.db.select<FileRow>(
      "SELECT * FROM cloud_files WHERE original = 'sent' LIMIT 200",
    );
    if (rows.length === 0) return false;
    const states = await this.api.fileStates(rows.map((r) => `o/${r.hash}`));
    for (const { hash } of rows) {
      const state = states.get(`o/${hash}`);
      if (state === 'done') await this.letGo(hash);
      else if (!state)
        // Cloudflare was emptied before the PC got it: send it again.
        await this.db.execute(
          "UPDATE cloud_files SET original = 'queued', upload = NULL WHERE hash = ?",
          [hash],
        );
    }
    return false;
  }

  private async letGo(hash: string): Promise<void> {
    await this.db.execute(
      "UPDATE cloud_files SET original = 'safe', upload = NULL WHERE hash = ?",
      [hash],
    );
    await this.backend.dropOriginal?.(hash);
  }

  // ------------------------------------------------------------------------------ Previews

  private async uploadThumbs(keepGoing: () => boolean): Promise<boolean> {
    for (;;) {
      const rows = await this.db.select<DbRow>(
        `SELECT i.id, i.thumb_v, COALESCE(c.tries, 0) AS tries FROM items i
           LEFT JOIN cloud_thumbs c ON c.item_id = i.id
          WHERE i.thumb_v > COALESCE(c.thumb_v, 0) AND i.status = 'ok' AND i.deleted_at IS NULL
            AND COALESCE(c.retry_at, 0) <= ? ORDER BY i.id DESC LIMIT 50`,
        [this.hooks.now()],
      );
      if (rows.length === 0) return false;
      for (const row of rows) {
        if (!keepGoing()) return true;
        const id = String(row.id);
        const version = Number(row.thumb_v);
        try {
          for (const size of THUMB_SIZES) {
            const bytes = await this.backend.readCache(`${size}/${id}`);
            if (bytes) await this.upload(`t/${id}/${version}-${size}`, bytesSource(bytes), null);
          }
          await this.db.execute(
            `INSERT INTO cloud_thumbs (item_id, thumb_v, have_v) VALUES (?1, ?2, ?2)
             ON CONFLICT (item_id) DO UPDATE SET thumb_v = excluded.thumb_v,
               have_v = excluded.have_v, tries = 0, retry_at = 0`,
            [id, version],
          );
        } catch (err) {
          if (err instanceof SyncError && err.code === 'storage_full') {
            this.storageFull = true;
            return false;
          }
          if (isStop(err)) throw err;
          logger.warn(`Sync: preview of ${id} failed`, err);
          await this.db.execute(
            `INSERT INTO cloud_thumbs (item_id, thumb_v, tries, retry_at) VALUES (?1, 0, 1, ?2)
             ON CONFLICT (item_id) DO UPDATE SET tries = tries + 1, retry_at = excluded.retry_at`,
            [id, this.hooks.now() + retryDelay(Number(row.tries) + 1)],
          );
        }
      }
    }
  }

  /** PC: previews that another device made. */
  private async downloadThumbs(keepGoing: () => boolean): Promise<boolean> {
    for (;;) {
      const rows = await this.db.select<DbRow>(
        `SELECT c.item_id, c.thumb_v, c.tries FROM cloud_thumbs c JOIN items i ON i.id = c.item_id
          WHERE c.thumb_v > c.have_v AND i.thumb_v = c.thumb_v AND c.retry_at <= ? LIMIT 50`,
        [this.hooks.now()],
      );
      if (rows.length === 0) return false;
      for (const row of rows) {
        if (!keepGoing()) return true;
        const id = String(row.item_id);
        const version = Number(row.thumb_v);
        let found = false;
        for (const size of THUMB_SIZES) {
          const bytes = await this.api.thumb(id, size, version);
          if (!bytes) continue;
          await this.platform.cache.put(`${size}/${id}`, bytes);
          if (size === 't512') found = true;
        }
        if (found) {
          await this.db.execute(
            'UPDATE cloud_thumbs SET have_v = ?, tries = 0, retry_at = 0 WHERE item_id = ?',
            [version, id],
          );
          await this.hooks.onThumbs(id);
        } else
          await this.db.execute(
            'UPDATE cloud_thumbs SET tries = tries + 1, retry_at = ? WHERE item_id = ?',
            [this.hooks.now() + retryDelay(Number(row.tries) + 1), id],
          );
      }
    }
  }

  // ------------------------------------------------------------------------------ The PC's side

  private async pickUp(pickup: Pickup): Promise<void> {
    const { hash } = pickup;
    if (!this.backend.pickUp) return;
    let owner = await this.owner(hash);
    if (!(await this.local(owner))) {
      const { relPath: path } = await this.backend.pickUp(hash, owner?.name || pickup.name || hash);
      if (owner) {
        await this.db.batch([
          { sql: 'UPDATE items SET file_path = ? WHERE file_hash = ?', params: [path, hash] },
          { sql: 'UPDATE font_files SET file_path = ? WHERE file_hash = ?', params: [path, hash] },
        ]);
      } else await this.hooks.onOrphan(pickup, path);
    }
    owner = await this.owner(hash);
    if (!owner) throw new Error('the picked up file has no item');
    const items = await this.db.select<DbRow>(
      `SELECT id FROM items WHERE file_hash = ?1
       UNION SELECT item_id FROM font_files WHERE file_hash = ?1`,
      [hash],
    );
    await this.hooks.onPickedUp(
      hash,
      items.map((r) => String(r.id)),
    );
    const file = await this.local(owner);
    if (!file) throw new Error('the picked up file is not in the library');
    const online = (await this.api.fileStates([`l/${hash}`])).get(`l/${hash}`) === 'ready';
    let hasLight = false;
    try {
      hasLight = await this.sendLight(hash, owner, file, online);
    } catch (err) {
      if (!(err instanceof SyncError && err.code === 'storage_full')) throw err;
      // Letting go of the original makes the room its lighter copy needs, so that comes later.
      this.storageFull = true;
      await this.db.execute(
        "INSERT OR IGNORE INTO cloud_files (hash, original, light) VALUES (?, 'safe', 'todo')",
        [hash],
      );
    }
    await this.api.confirm(hash, !hasLight);
  }

  /** A phone asked for the full original. */
  private async sendRequested(hash: string): Promise<void> {
    const owner = await this.owner(hash);
    const file = await this.local(owner);
    if (!owner || !file) {
      await this.api.requestFailed(hash);
      return;
    }
    await this.upload(`o/${hash}`, file, owner.name || null);
  }

  /** Compares what is on Cloudflare with the library: removes what no item needs any more, and
   * queues what is missing. */
  private async reconcile(): Promise<void> {
    const online = await this.api.allFiles();
    const [hashes, thumbs, files] = await Promise.all([
      this.db.select<DbRow>(
        `SELECT file_hash AS hash FROM items WHERE file_hash IS NOT NULL AND cloud_skip = 0
         UNION SELECT ff.file_hash FROM font_files ff JOIN items i ON i.id = ff.item_id
          WHERE i.cloud_skip = 0`,
      ),
      this.db.select<DbRow>(
        `SELECT i.id, COALESCE(c.thumb_v, 0) AS v, COALESCE(c.have_v, 0) AS have FROM items i
           LEFT JOIN cloud_thumbs c ON c.item_id = i.id`,
      ),
      this.db.select<DbRow>("SELECT hash FROM cloud_files WHERE light = 'online'"),
    ]);
    const wanted = new Set(hashes.map((r) => String(r.hash)));
    const versions = new Map(thumbs.map((r) => [String(r.id), Number(r.v)]));
    const old = this.hooks.now() - DAY;

    const extras: string[] = [];
    for (const [key, entry] of online) {
      if (key.startsWith('l/')) {
        if (!wanted.has(key.slice(2)) && entry.created_at < old) extras.push(key);
      } else if (key.startsWith('t/')) {
        const [, id, rest] = key.split('/');
        const version = versions.get(id);
        const isOld = version === undefined || Number.parseInt(rest, 10) < version;
        if (isOld && entry.created_at < old) extras.push(key);
      }
    }
    if (extras.length > 0) await this.api.deleteFiles(extras);

    const lostLights = files
      .map((r) => String(r.hash))
      .filter((hash) => wanted.has(hash) && !online.has(`l/${hash}`));
    const lostThumbs = thumbs
      .filter((r) => Number(r.v) > 0 && r.have === r.v)
      .filter((r) => !online.has(`t/${String(r.id)}/${Number(r.v)}-t512`))
      .map((r) => String(r.id));
    if (lostLights.length + lostThumbs.length === 0) return;
    await this.db.batch([
      {
        sql: `UPDATE cloud_files SET light = 'todo', tries = 0, retry_at = 0
              WHERE hash IN (SELECT value FROM json_each(?))`,
        params: [JSON.stringify(lostLights)],
      },
      {
        sql: 'UPDATE cloud_thumbs SET thumb_v = 0 WHERE item_id IN (SELECT value FROM json_each(?))',
        params: [JSON.stringify(lostThumbs)],
      },
    ]);
  }
}

function retryDelay(tries: number): number {
  return Math.min(LAST_RETRY, FIRST_RETRY * 2 ** Math.min(tries - 1, 12));
}

function parseUpload(text: string | null): PartialUpload | null {
  try {
    return text ? (JSON.parse(text) as PartialUpload) : null;
  } catch {
    return null;
  }
}

export function bytesSource(bytes: Uint8Array<ArrayBuffer>, type?: string): FileSource {
  return {
    size: bytes.byteLength,
    type: type ?? sniffPicture(bytes),
    slice: (start, end) => Promise.resolve(bytes.slice(start, end)),
  };
}

/** Previews are WebP from the PC and JPEG or PNG from a phone. */
function sniffPicture(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  return 'image/webp';
}

export function isHeic(name: string | null, type: string | null): boolean {
  return /^image\/hei[cf]/.test(type ?? '') || /^hei[cf]$/.test(extensionOf(name ?? ''));
}
