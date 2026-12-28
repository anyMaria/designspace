import type { DbRow, Platform, SyncBackend } from '@/platform/types';
import { LATEST_SCHEMA_VERSION } from '@/db/migrator';
import { newId } from '@/lib/ids';
import { sha256Hex } from '@/lib/sha256';
import { logger } from '@/lib/logger';
import { useSettingsStore } from '@/state/settingsStore';
import { SyncApi, SyncError, type PullResponse } from './api';
import type { ClaudeOp, ClaudeStatus, SharedPlace } from './claudeTypes';
import { FilesSync, isHeic, type FilesHooks } from './files';
import { gateOf, type WriteGate } from './gate';
import { noteOwnFiles, notePaths, noteRemote } from './local';
import { mergeOps, wipeStatements, type MergeResult } from './merge';
import { collectChanges, markSent, type Op } from './ops';
import { addChanged, type Changed } from './refresh';
import { packSnapshot, unpackSnapshot } from './snapshot';
import { useSyncStore } from './syncStore';

/** Keeps this device and Cloudflare the same: read what others changed, send what changed here,
 * then move files. See docs/SYNC_PLAN.md. */

export interface EngineHooks extends Omit<FilesHooks, 'onProgress'> {
  /** Rows changed: show it. */
  onMerged(changed: Changed, copies: number): Promise<void>;
  /** Started again from another library's data. */
  onReplaced(): Promise<void>;
  addText(text: string): Promise<unknown>;
  addFile(bytes: Uint8Array<ArrayBuffer>, name: string | null, type: string | null): Promise<void>;
  /** Does in the library what Claude did in a conversation. */
  doForClaude(op: ClaudeOp): Promise<void>;
  /** All that was waiting is done: tell the owner. */
  onClaudeDone(): void;
  /** The notebooks and mood boards that are shared with Claude. */
  sharedWithClaude(): Promise<SharedPlace[]>;
}

interface SyncStateRow extends DbRow {
  capture: number;
  device_num: number;
  last_ms: number;
  epoch: string | null;
  cursor: number;
  snapshot_seq: number;
}

const EVERY = 30_000;
const EVERY_HIDDEN = 60_000;
const AFTER_WRITE = 2_000;
const LONGEST_WAIT = 10 * 60_000;
/** A new snapshot after this many log entries, so a new phone has little to catch up on. */
const SNAPSHOT_AFTER = 500;
/** A phone leaves what the Shortcut sent to the PC, unless the PC doesn't take it. */
const PC_FIRST = 2 * 60_000;
/** What Claude did but can't be done here is given up after this many tries: the rest waits for it. */
const CLAUDE_TRIES = 5;
/** Unsent changes that are carried over to another library's data. */
const CARRY = 'sync_carry';
/** What this library's changes were read with: the version of the database, and how far to read
 * again after an update. */
const READ_WITH = 'sync_read_with';

export class SyncEngine {
  readonly api: SyncApi;
  private platform: Platform;
  private backend: SyncBackend;
  private hooks: EngineHooks;
  private gate: WriteGate;
  private files: FilesSync;
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private started = false;
  private stops: (() => void)[] = [];
  private inboxFailed = new Map<string, number>();
  private claudeFailed = new Map<string, number>();

  constructor(platform: Platform, backend: SyncBackend, hooks: EngineHooks) {
    this.platform = platform;
    this.backend = backend;
    this.hooks = hooks;
    this.gate = gateOf(platform);
    this.api = new SyncApi(backend);
    this.files = new FilesSync(platform, backend, this.api, {
      makeLight: hooks.makeLight,
      onPickedUp: hooks.onPickedUp,
      onOrphan: hooks.onOrphan,
      onThumbs: hooks.onThumbs,
      now: hooks.now,
      onProgress: ({ left, storageFull }) =>
        useSyncStore.setState({ filesLeft: left, storageFull }),
    });
  }

  // ------------------------------------------------------------------------------ Running

  /** Begins to sync by itself, if this device is connected. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const soon = (): void => this.schedule(AFTER_WRITE);
    this.stops.push(this.gate.onWrite(soon));
    if (typeof document !== 'undefined') {
      const wake = (): void => {
        if (document.visibilityState === 'visible') this.schedule(0);
      };
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('online', wake);
      this.stops.push(() => {
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('online', wake);
      });
    }
    this.schedule(0);
  }

  stop(): void {
    this.started = false;
    this.stops.splice(0).forEach((f) => f());
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private dueAt = 0;
  private schedule(delay: number): void {
    if (!this.started) return;
    if (this.running) {
      if (delay <= AFTER_WRITE) this.again = true;
      return;
    }
    const at = Date.now() + delay;
    if (this.timer && this.dueAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.dueAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, delay);
  }

  tidyFilesSoon(): void {
    this.files.reconcileSoon();
    this.schedule(AFTER_WRITE);
  }

  /** One round now (or the one that is running). Never throws: the outcome is in `syncStore`. */
  syncNow(): Promise<void> {
    this.running ??= this.round().finally(() => {
      this.running = null;
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const wait = this.failures > 0 ? EVERY * 2 ** Math.min(this.failures - 1, 5) : EVERY;
      const normal = Math.min(LONGEST_WAIT, hidden ? Math.max(wait, EVERY_HIDDEN) : wait);
      const next = this.again && this.failures === 0 ? AFTER_WRITE : normal;
      this.again = false;
      this.schedule(next);
    });
    return this.running;
  }

  private async round(): Promise<void> {
    const status = await this.backend.status();
    if (!status) {
      useSyncStore.setState({ phase: 'off', address: null });
      return;
    }
    useSyncStore.setState({ address: status.address });
    if (this.backend.role === 'pc' && useSettingsStore.getState().offlineMode) {
      useSyncStore.setState({ phase: 'offline' });
      return;
    }
    useSyncStore.setState({ phase: 'syncing' });
    try {
      await this.once(status.num);
      this.failures = 0;
      useSyncStore.setState({ phase: 'idle', error: null, lastSyncAt: this.hooks.now() });
    } catch (err) {
      this.failures++;
      const code = err instanceof SyncError ? err.code : 'unexpected';
      if (code === 'offline') useSyncStore.setState({ phase: 'offline', error: null });
      else if (code === 'not_paired') useSyncStore.setState({ phase: 'signed_out', error: code });
      else {
        logger.error('Sync failed', err);
        useSyncStore.setState({ phase: 'error', error: code });
      }
    }
  }

  private async state(): Promise<SyncStateRow> {
    const [row] = await this.platform.db.select<SyncStateRow>('SELECT * FROM sync_state');
    return row;
  }

  /** Reads, sends, and moves files once. Throws when it can't. */
  async once(deviceNum = 0): Promise<void> {
    let state = await this.state();
    if (deviceNum > 0 && state.device_num !== deviceNum) {
      await this.gate.quiet.execute('UPDATE sync_state SET device_num = ?', [deviceNum]);
      state = await this.state();
    }
    if (!state.epoch) {
      if (this.backend.role === 'pc') await this.startLibrary();
      else await this.replaceLibrary();
    } else if (!state.capture) await this.gate.quiet.execute('UPDATE sync_state SET capture = 1');

    await this.readAgainAfterUpdate();
    let pulled = await this.pullAll();
    while (await this.pushAll()) pulled = await this.pullAll();
    useSyncStore.setState({ storage: pulled.storage, waiting: pulled.waiting });
    if (this.backend.role === 'pc') await this.maybeSnapshot(pulled.snapshotSeq);

    await this.takeInbox(pulled);
    if (pulled.claude) await this.withClaude(pulled.claude);
    const more = await this.files.run(pulled, () => !this.again);
    if (more) this.again = true;
  }

  // ------------------------------------------------------------------------------ Changes

  /** The version before this one skipped what it didn't know, such as notebooks that came from a
   * device that was updated first. So after an update everything is read once more. */
  private async readAgainAfterUpdate(): Promise<void> {
    if ((await this.readWith()).schema === LATEST_SCHEMA_VERSION) return;
    const { cursor } = await this.state();
    if (this.backend.role === 'web') await this.catchUp(cursor);
    else if (cursor > 0) await this.noteReadWith(cursor, 0);
    else await this.noteReadWith(0);
  }

  private async readWith(): Promise<{ schema: number; until: number }> {
    const [row] = await this.platform.db.select('SELECT value FROM meta WHERE key = ?', [
      READ_WITH,
    ]);
    return row
      ? (JSON.parse(String(row.value)) as { schema: number; until: number })
      : { schema: 0, until: 0 };
  }

  private noteReadWith(until: number, cursor?: number): Promise<void> {
    return this.gate.quiet.batch([
      {
        sql: 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        params: [READ_WITH, JSON.stringify({ schema: LATEST_SCHEMA_VERSION, until })],
      },
      ...(cursor === undefined
        ? []
        : [{ sql: 'UPDATE sync_state SET cursor = ?', params: [cursor] }]),
    ]);
  }

  private async pullAll(): Promise<PullResponse> {
    const { until } = await this.readWith();
    const changed: Changed = new Map();
    let copies = 0;
    for (;;) {
      const { epoch, cursor } = await this.state();
      let pulled: PullResponse;
      try {
        pulled = await this.api.pull(epoch, cursor);
      } catch (err) {
        // Cloudflare was emptied: this library fills it again.
        if (!(err instanceof SyncError && err.code === 'no_library')) throw err;
        if (this.backend.role !== 'pc') throw err;
        await this.startLibrary();
        continue;
      }
      if (pulled.status !== 'ok') {
        if (pulled.status === 'too_old' && cursor < until && this.backend.role === 'pc')
          await this.noteReadWith(0, until); // the log doesn't go back that far: go on from here
        else if (this.backend.role === 'pc') await this.startLibrary();
        else if (pulled.status === 'too_old') await this.catchUp();
        else await this.replaceLibrary();
        continue;
      }
      if (pulled.cursor > cursor)
        await this.gate.exclusive(async (db) => {
          await noteOwnFiles(db, this.backend.role);
          for (const entry of pulled.changes) {
            const ops = JSON.parse(entry.body) as Op[];
            const result = await this.mergeRemote(db, ops, entry.seq <= until);
            addChanged(changed, result.changed);
            copies += result.copies;
            // Each entry counts at once: merging one twice does nothing, skipping one would.
            await db.execute('UPDATE sync_state SET cursor = MAX(cursor, ?)', [entry.seq]);
          }
          await db.execute('UPDATE sync_state SET cursor = MAX(cursor, ?)', [pulled.cursor]);
        });
      if (!pulled.more) {
        if (changed.size > 0) await this.hooks.onMerged(changed, copies);
        return pulled;
      }
    }
  }

  private async mergeRemote(db: Platform['db'], ops: Op[], again = false): Promise<MergeResult> {
    const result = await mergeOps(db, ops, { again });
    await noteRemote(db, this.backend.role, ops);
    return result;
  }

  /** Sends one batch. Returns whether there was anything to send. */
  private async pushAll(): Promise<boolean> {
    let sentAny = false;
    for (;;) {
      const { epoch, cursor } = await this.state();
      if (!epoch) return sentAny;
      const out = await this.gate.exclusive((db) => collectChanges(db));
      if (out.ops.length === 0) return sentAny;
      try {
        await this.api.push(epoch, cursor, JSON.stringify(out.ops));
      } catch (err) {
        if (err instanceof SyncError && err.code === 'pull_first') return true;
        if (!(err instanceof SyncError && err.code === 'too_large' && out.ops.length === 1))
          throw err;
        // One enormous row must not stop everything else from syncing.
        logger.error(`Sync: ${out.ops[0].t} ${out.ops[0].k} is too large to send`);
      }
      await this.gate.exclusive((db) => markSent(db, out.sent));
      sentAny = true;
    }
  }

  // ------------------------------------------------------------------------------ Whole libraries

  private async uploadSnapshot(epoch: string, seq: number, bytes: Uint8Array<ArrayBuffer>) {
    const key = `s/${epoch}-${newId()}`;
    await this.files.uploadSnapshot(key, bytes);
    await this.api.setSnapshot(key, epoch, seq);
  }

  /** PC: this library becomes the shared one. Phones that had another one start again from it. */
  async startLibrary(): Promise<void> {
    const epoch = newId();
    await this.gate.quiet.execute(
      'UPDATE sync_state SET capture = 1, epoch = NULL, cursor = 0, snapshot_seq = 0',
    );
    const { bytes, upTo } = await this.gate.exclusive(async (db) => {
      const [{ last_ms }] = await db.select<SyncStateRow>('SELECT * FROM sync_state');
      return { bytes: await packSnapshot(db), upTo: last_ms * 1000 + 999 };
    });
    await this.uploadSnapshot(epoch, 0, bytes);
    await this.gate.exclusive((db) =>
      db.batch([
        { sql: 'UPDATE sync_fields SET dirty = 0 WHERE clock <= ?', params: [upTo] },
        { sql: 'UPDATE sync_state SET epoch = ?, cursor = 0', params: [epoch] },
      ]),
    );
    await this.noteReadWith(0);
    this.files.reconcileSoon();
  }

  private async maybeSnapshot(serverSeq: number): Promise<void> {
    const { cursor, epoch } = await this.state();
    if (!epoch || cursor - serverSeq < SNAPSHOT_AFTER) return;
    // Only when nothing is waiting to be sent is this library exactly what the log says.
    const packed = await this.gate.exclusive(async (db) => {
      const [{ n }] = await db.select<{ n: number }>(
        'SELECT COUNT(*) AS n FROM sync_fields WHERE dirty = 1',
      );
      const [row] = await db.select<SyncStateRow>('SELECT * FROM sync_state');
      return n > 0 ? null : { seq: row.cursor, bytes: await packSnapshot(db) };
    });
    if (packed) await this.uploadSnapshot(epoch, packed.seq, packed.bytes);
  }

  /** Phone: begins (again) from the PC's library. What changed here and wasn't sent yet is put back
   * on top; it is stored first, so closing the app half-way loses nothing. */
  async replaceLibrary(onProgress: (done: number) => void = () => undefined): Promise<void> {
    const snapshot = await this.api.snapshot();
    await this.gate.exclusive(async (db) => {
      await noteOwnFiles(db, 'web');
      const [saved] = await db.select('SELECT value FROM meta WHERE key = ?', [CARRY]);
      const own = await collectChanges(db, Number.POSITIVE_INFINITY);
      const carried = [...(saved ? (JSON.parse(String(saved.value)) as Op[]) : []), ...own.ops];
      await db.batch([
        {
          sql: 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          params: [CARRY, JSON.stringify(carried)],
        },
        ...wipeStatements(),
        { sql: 'UPDATE sync_state SET epoch = NULL, cursor = 0' },
      ]);
      for await (const { ops, done } of unpackSnapshot(snapshot.body)) {
        await this.mergeRemote(db, ops);
        onProgress(done);
      }
      if (carried.length > 0) await mergeOps(db, carried, { asLocal: true });
      await notePaths(db, null);
      await db.batch([
        {
          sql: 'UPDATE sync_state SET epoch = ?, cursor = ?, capture = 1',
          params: [snapshot.epoch, snapshot.seq],
        },
        { sql: 'DELETE FROM meta WHERE key = ?', params: [CARRY] },
      ]);
    });
    await this.noteReadWith(0);
    await this.hooks.onReplaced();
  }

  /** Phone, after more than a month away: the snapshot has what the log has forgotten. After an
   * update of the app, `until` is how far it had read before. */
  private async catchUp(until = 0): Promise<void> {
    const snapshot = await this.api.snapshot();
    await this.gate.exclusive(async (db) => {
      await noteOwnFiles(db, 'web');
      for await (const { ops } of unpackSnapshot(snapshot.body))
        await this.mergeRemote(db, ops, true);
      await db.execute('UPDATE sync_state SET cursor = ?', [snapshot.seq]);
    });
    await this.noteReadWith(until);
    await this.hooks.onReplaced();
  }

  // ------------------------------------------------------------------------------ The Shortcut

  private async takeInbox(pulled: PullResponse): Promise<void> {
    for (const { id, type, createdAt } of pulled.inbox) {
      const heic = isHeic(null, type);
      const mine = this.backend.role === 'pc' ? !heic : heic || pulled.now - createdAt > PC_FIRST;
      if (!mine || (this.inboxFailed.get(id) ?? 0) > this.hooks.now()) continue;
      try {
        const entry = await this.api.claimInbox(id);
        if (entry.text !== null) await this.hooks.addText(entry.text);
        else await this.hooks.addFile(await this.api.inboxFile(id), entry.name, entry.type);
        await this.api.finishInbox(id);
      } catch (err) {
        if (err instanceof SyncError && (err.code === 'offline' || err.code === 'not_paired'))
          throw err;
        if (err instanceof SyncError && err.code === 'taken') continue;
        logger.warn('Sync: could not add what the Shortcut sent', err);
        this.inboxFailed.set(id, this.hooks.now() + LONGEST_WAIT);
      }
    }
  }

  // ------------------------------------------------------------------------------ Claude

  private async withClaude(status: ClaudeStatus): Promise<void> {
    useSyncStore.setState({ claude: status.connected });
    if (status.waiting > 0 && !(await this.takeFromClaude())) return;
    await this.shareWithClaude(status);
  }

  /** Does what Claude did since the last time, in order. Returns whether nothing is left. */
  private async takeFromClaude(): Promise<boolean> {
    for (;;) {
      const { ops } = await this.api.claimFromClaude();
      if (ops.length === 0) {
        this.hooks.onClaudeDone();
        const { waiting } = await this.api.claudeStatus(); // another device may be busy with some
        return waiting === 0;
      }
      for (const { id, op } of ops) {
        try {
          await this.hooks.doForClaude(op);
        } catch (err) {
          if (err instanceof SyncError) throw err;
          const tries = (this.claudeFailed.get(id) ?? 0) + 1;
          this.claudeFailed.set(id, tries);
          logger.error('Sync: could not add what Claude sent', err);
          if (tries < CLAUDE_TRIES) {
            this.hooks.onClaudeDone();
            return false;
          }
        }
        await this.api.finishForClaude(id);
      }
      this.again = true; // the other devices want to see it
    }
  }

  /** Keeps what Claude can read the same as the library, and takes away what isn't shared. */
  private async shareWithClaude({ connected, places }: ClaudeStatus): Promise<void> {
    const shared = connected ? await this.hooks.sharedWithClaude() : [];
    for (const place of shared) {
      const hash = await sha256Hex(new TextEncoder().encode(JSON.stringify(place)));
      if (places[place.id] === hash) continue;
      try {
        await this.api.shareWithClaude(place, hash);
      } catch (err) {
        // Claude added something, or was disconnected, just now: the next round sees it.
        const later = ['claude_waiting', 'not_connected'];
        if (err instanceof SyncError && later.includes(err.code)) return;
        throw err;
      }
    }
    for (const id of Object.keys(places))
      if (!shared.some((place) => place.id === id)) await this.api.unshareWithClaude(id);
  }
}
