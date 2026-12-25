import type { Database, SqlValue } from 'sql.js';
import type { DbRow, DbStatement, Platform } from '@/platform/types';
import { collectChanges, exportAll, markSent, type Op } from '@/sync/ops';
import { mergeOps } from '@/sync/merge';
import { SYNC_TABLES, allColumns, SHARED_SETTINGS } from '@/sync/schema';
import { migratedDb } from './migratedDb';

/** `Platform['db']` over a real in-memory SQLite. */
export function platformDb(db: Database): Platform['db'] {
  const select = <T extends DbRow>(sql: string, params: unknown[] = []): Promise<T[]> => {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params as SqlValue[]);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return Promise.resolve(rows);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    } finally {
      stmt.free();
    }
  };
  return {
    select,
    execute: (sql, params = []) => {
      db.run(sql, params as SqlValue[]);
      return Promise.resolve({ changes: db.getRowsModified() });
    },
    batch: (statements: DbStatement[]) => {
      db.run('BEGIN');
      try {
        for (const s of statements) db.run(s.sql, (s.params ?? []) as SqlValue[]);
        db.run('COMMIT');
      } catch (err) {
        db.run('ROLLBACK');
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
      return Promise.resolve();
    },
  };
}

/** The part of the Worker that matters for merging: one ordered log, and a push is refused until
 * the device has read everything before it. */
export class FakeLog {
  entries: { device: number; body: string }[] = [];
}

export class FakeDevice {
  raw: Database;
  db: Platform['db'];
  num: number;
  private log: FakeLog;
  private cursor = 0;

  private constructor(raw: Database, num: number, log: FakeLog) {
    this.raw = raw;
    this.db = platformDb(raw);
    this.num = num;
    this.log = log;
  }

  static async create(num: number, log: FakeLog): Promise<FakeDevice> {
    const device = new FakeDevice(await migratedDb(), num, log);
    device.raw.run('UPDATE sync_state SET device_num = ?', [num]);
    return device;
  }

  startCapturing(): void {
    this.raw.run('UPDATE sync_state SET capture = 1');
  }

  /** Begins from everything another device has. */
  async startFrom(other: FakeDevice): Promise<void> {
    for await (const ops of exportAll(other.db, 7))
      await mergeOps(this.db, JSON.parse(JSON.stringify(ops)) as Op[]);
    this.cursor = other.cursor;
    this.startCapturing();
  }

  async pull(): Promise<void> {
    while (this.cursor < this.log.entries.length) {
      const entry = this.log.entries[this.cursor];
      if (entry.device !== this.num) await mergeOps(this.db, JSON.parse(entry.body) as Op[]);
      this.cursor++;
    }
  }

  async sync(maxBytes = 1_000_000): Promise<void> {
    for (;;) {
      await this.pull();
      const { ops, sent, more } = await collectChanges(this.db, maxBytes);
      if (ops.length === 0) return;
      this.log.entries.push({ device: this.num, body: JSON.stringify(ops) });
      await markSent(this.db, sent);
      if (!more) return this.pull();
    }
  }

  /** Everything that should be the same on every device, as text. */
  async dump(): Promise<string> {
    const lines: string[] = [];
    for (const table of SYNC_TABLES) {
      const columns = allColumns(table).join(', ');
      const rows = await this.db.select(
        `SELECT ${columns} FROM ${table.name} ORDER BY ${table.key.join(', ')}`,
      );
      for (const row of rows) lines.push(`${table.name} ${JSON.stringify(row)}`);
    }
    const [settings] = await this.db.select("SELECT value FROM meta WHERE key = 'settings'");
    const parsed = JSON.parse(String(settings?.value ?? '{}')) as Record<string, unknown>;
    for (const key of SHARED_SETTINGS) lines.push(`setting ${key} ${JSON.stringify(parsed[key])}`);
    return lines.join('\n');
  }
}
