/// <reference lib="webworker" />
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm';
import type { DbRow } from '@/platform/types';
import type { DbAnswer, DbCall } from './dbWorker.protocol';

declare const self: DedicatedWorkerGlobalScope;

/** The library's database on a phone or tablet: real SQLite in the browser's private file system.
 * It lives in a worker because only a worker may write there without waiting. */

const FILE = '/library.sqlite3';
type Bindable = string | number | null | Uint8Array;

let db: Database | null = null;
let erase: () => Promise<unknown> = () => Promise.resolve();

async function open(): Promise<void> {
  if (db) return;
  const sqlite3 = await sqlite3InitModule();
  const pool = await sqlite3.installOpfsSAHPoolVfs({ directory: '/db', initialCapacity: 6 });
  erase = () => pool.wipeFiles();
  const opened = new pool.OpfsSAHPoolDb(FILE);
  // One tab holds the file at a time, so the write-ahead log needs no shared memory.
  opened.exec([
    'PRAGMA locking_mode = exclusive;',
    'PRAGMA journal_mode = WAL;',
    'PRAGMA synchronous = FULL;',
    'PRAGMA foreign_keys = ON;',
  ]);
  db = opened;
}

function run(call: DbCall): Omit<DbAnswer & { ok: true }, 'id' | 'ok'> {
  if (!db) throw new Error('The library is not open');
  if (call.op === 'select')
    return {
      rows: db.exec({
        sql: call.sql,
        bind: call.params as Bindable[],
        rowMode: 'object',
        returnValue: 'resultRows',
      }) as DbRow[],
    };
  if (call.op === 'execute') {
    db.exec({ sql: call.sql, bind: call.params as Bindable[] });
    return { changes: db.changes() };
  }
  if (call.op === 'batch') {
    const { statements } = call;
    db.exec('BEGIN');
    try {
      for (const s of statements) db.exec({ sql: s.sql, bind: (s.params ?? []) as Bindable[] });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return {};
}

async function handle(call: DbCall): Promise<Omit<DbAnswer & { ok: true }, 'id' | 'ok'>> {
  if (call.op === 'open') {
    await open();
    return {};
  }
  if (call.op === 'erase') {
    db?.close();
    db = null;
    await erase();
    return {};
  }
  return run(call);
}

// One call after the other, in the order they came.
let last: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<DbCall>) => {
  const { id } = event.data;
  last = last
    .then(() => handle(event.data))
    .then((result) => self.postMessage({ id, ok: true, ...result } satisfies DbAnswer))
    .catch((err: unknown) =>
      self.postMessage({
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies DbAnswer),
    );
};
