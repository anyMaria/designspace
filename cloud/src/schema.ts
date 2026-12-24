import type { Env } from './env';

/** Created on the first request after a deploy, so the owner never runs a database command. Only
 * ever add statements at the end; every one must be safe to run again. */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS state (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     epoch TEXT, snapshot_key TEXT, snapshot_seq INTEGER NOT NULL DEFAULT 0,
     pruned_to INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
     pair_failures INTEGER NOT NULL DEFAULT 0, pair_window INTEGER NOT NULL DEFAULT 0)`,
  `INSERT OR IGNORE INTO state (id) VALUES (1)`,
  `CREATE TABLE IF NOT EXISTS devices (
     id TEXT PRIMARY KEY, num INTEGER NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE, cursor INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, revoked_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS pair_codes (
     code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`,
  // AUTOINCREMENT: numbers are never used again, also after the log is emptied.
  `CREATE TABLE IF NOT EXISTS changes (
     seq INTEGER PRIMARY KEY AUTOINCREMENT, epoch TEXT NOT NULL, device TEXT NOT NULL,
     body TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS files (
     key TEXT PRIMARY KEY, size INTEGER NOT NULL, type TEXT NOT NULL, name TEXT,
     state TEXT NOT NULL CHECK (state IN ('uploading','ready','done')),
     purpose TEXT, upload_id TEXT, device TEXT, created_at INTEGER NOT NULL, expires_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS files_purpose ON files(purpose, state) WHERE purpose IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS requests (
     hash TEXT PRIMARY KEY, device TEXT NOT NULL, created_at INTEGER NOT NULL, failed INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS inbox (
     id TEXT PRIMARY KEY, file_key TEXT, name TEXT, type TEXT, size INTEGER, text TEXT,
     created_at INTEGER NOT NULL, claimed_by TEXT, claimed_at INTEGER)`,
];

const ready = new WeakMap<D1Database, Promise<unknown>>();

export function ensureSchema(env: Env): Promise<unknown> {
  let promise = ready.get(env.DB);
  if (!promise) {
    promise = env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
    promise.catch(() => ready.delete(env.DB));
    ready.set(env.DB, promise);
  }
  return promise;
}
