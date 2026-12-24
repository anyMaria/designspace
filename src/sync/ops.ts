import type { DbRow, Platform } from '@/platform/types';
import {
  allColumns,
  ROW,
  SETTINGS_TABLE,
  SHARED_SETTINGS,
  splitKey,
  SYNC_TABLES,
  TABLE_BY_NAME,
  joinKey,
  type SyncTable,
} from './schema';

/** Reading this device's changes out of the database, in the form they travel in. */

export type Value = string | number | null;

/** What happened to one row. */
export interface Op {
  /** Table and key. */
  t: string;
  k: string;
  /** When the row was made or deleted; missing when only some fields changed. */
  c?: number;
  /** Deleted. */
  x?: 1;
  /** The columns that never change after the row is made. */
  s?: Value[];
  /** field → [when it changed, its columns' values…] */
  f?: Record<string, [number, ...Value[]]>;
}

/** A change that was sent, so it can be ticked off: table, key, field, clock. */
export type SentMark = [string, string, string, number];

type Db = Platform['db'];

interface DirtyRow extends DbRow {
  tbl: string;
  pk: string;
  field: string;
  clock: number;
  gone: number;
}

const READ_CHUNK = 200;

/** `SELECT` of rows by key, whatever the key looks like. */
export async function readRows(
  db: Db,
  table: SyncTable,
  keys: string[],
  columns = allColumns(table),
): Promise<Map<string, DbRow>> {
  const out = new Map<string, DbRow>();
  const on = table.key.map((c, i) => `r.${c} = json_extract(j.value, '$[${i}]')`).join(' AND ');
  for (let i = 0; i < keys.length; i += READ_CHUNK) {
    const chunk = keys.slice(i, i + READ_CHUNK).map(splitKey);
    const rows = await db.select(
      `SELECT ${columns.map((c) => `r.${c}`).join(', ')} FROM json_each(?) j JOIN ${table.name} r ON ${on}`,
      [JSON.stringify(chunk)],
    );
    for (const row of rows) out.set(joinKey(table.key.map((c) => String(row[c]))), row);
  }
  return out;
}

export function fieldValues(table: SyncTable, field: string, row: DbRow): Value[] {
  return table.fields[field].map((c) => row[c] as Value);
}

function wholeRow(
  table: SyncTable,
  pk: string,
  row: DbRow,
  clock: number,
  fieldClocks: Map<string, number> | undefined,
): Op {
  const f: NonNullable<Op['f']> = {};
  for (const field of Object.keys(table.fields))
    f[field] = [fieldClocks?.get(field) ?? clock, ...fieldValues(table, field, row)];
  return { t: table.name, k: pk, c: clock, s: table.fixed.map((c) => row[c] as Value), f };
}

export async function readSharedSettings(db: Db): Promise<Record<string, unknown>> {
  const [row] = await db.select("SELECT value FROM meta WHERE key = 'settings'");
  try {
    return row ? (JSON.parse(String(row.value)) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function settingOp(key: string, clock: number, settings: Record<string, unknown>): Op {
  const value = settings[key] === undefined ? null : JSON.stringify(settings[key]);
  return { t: SETTINGS_TABLE, k: key, f: { value: [clock, value] } };
}

const TABLE_ORDER = new Map(SYNC_TABLES.map((t, i) => [t.name, i]));

/** Deletions first and children before their parents, then everything else with parents before
 * their children: a name or a pair that was freed can be used again in the same batch. */
function inOrder(a: { t: string; x: boolean }, b: { t: string; x: boolean }): number {
  if (a.x !== b.x) return a.x ? -1 : 1;
  const d = (TABLE_ORDER.get(a.t) ?? 99) - (TABLE_ORDER.get(b.t) ?? 99);
  return a.x ? -d : d;
}

export interface Outgoing {
  ops: Op[];
  sent: SentMark[];
  /** There is more than fitted in `maxBytes`. */
  more: boolean;
}

/** The changes other devices don't have yet, up to about `maxBytes` of JSON. */
export async function collectChanges(db: Db, maxBytes = 1_000_000): Promise<Outgoing> {
  const dirty = await db.select<DirtyRow>(
    'SELECT tbl, pk, field, clock, gone FROM sync_fields WHERE dirty = 1',
  );
  const rows = new Map<string, { t: string; k: string; x: boolean; marks: DirtyRow[] }>();
  for (const d of dirty) {
    const id = `${d.tbl}\n${d.pk}`;
    const entry = rows.get(id) ?? { t: d.tbl, k: d.pk, x: false, marks: [] };
    if (d.field === ROW && d.gone === 1) entry.x = true;
    entry.marks.push(d);
    rows.set(id, entry);
  }
  const queue = [...rows.values()].sort(inOrder);
  const settings = queue.some((e) => e.t === SETTINGS_TABLE) ? await readSharedSettings(db) : {};

  const out: Outgoing = { ops: [], sent: [], more: false };
  const vanished: SentMark[] = [];
  let bytes = 0;
  for (let i = 0; i < queue.length && !out.more; i += READ_CHUNK) {
    const chunk = queue.slice(i, i + READ_CHUNK);
    const current = new Map<string, Map<string, DbRow>>();
    for (const table of SYNC_TABLES) {
      const keys = chunk.filter((e) => e.t === table.name && !e.x).map((e) => e.k);
      if (keys.length > 0) current.set(table.name, await readRows(db, table, keys));
    }
    for (const entry of chunk) {
      const marks = entry.marks.map((m): SentMark => [m.tbl, m.pk, m.field, m.clock]);
      const op = toOp(entry, current, settings);
      if (!op) {
        vanished.push(...marks); // deleted together with its parent
        continue;
      }
      bytes += JSON.stringify(op).length + 1;
      if (bytes > maxBytes && out.ops.length > 0) {
        out.more = true;
        break;
      }
      out.ops.push(op);
      out.sent.push(...marks);
    }
  }
  if (vanished.length > 0)
    await db.execute(`DELETE FROM sync_fields WHERE (tbl, pk, field, clock) IN (${MARKS_SQL})`, [
      JSON.stringify(vanished),
    ]);
  return out;
}

function toOp(
  entry: { t: string; k: string; x: boolean; marks: DirtyRow[] },
  current: Map<string, Map<string, DbRow>>,
  settings: Record<string, unknown>,
): Op | null {
  const clocks = new Map(entry.marks.map((m) => [m.field, m.clock]));
  const rowClock = clocks.get(ROW);
  if (entry.x) return { t: entry.t, k: entry.k, c: rowClock, x: 1 };
  if (entry.t === SETTINGS_TABLE) return settingOp(entry.k, entry.marks[0].clock, settings);
  const table = TABLE_BY_NAME.get(entry.t);
  const row = current.get(entry.t)?.get(entry.k);
  if (!table || !row) return null;
  if (rowClock !== undefined) return wholeRow(table, entry.k, row, rowClock, clocks);
  const f: NonNullable<Op['f']> = {};
  for (const [field, clock] of clocks)
    if (table.fields[field]) f[field] = [clock, ...fieldValues(table, field, row)];
  return { t: entry.t, k: entry.k, f };
}

const MARKS_SQL = `SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
  json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)`;

/** Ticks off what the server accepted. A field that changed again meanwhile has a new clock and
 * stays on the list. */
export async function markSent(db: Db, sent: SentMark[]): Promise<void> {
  if (sent.length === 0) return;
  await db.execute(
    `UPDATE sync_fields SET dirty = 0 WHERE (tbl, pk, field, clock) IN (${MARKS_SQL})`,
    [JSON.stringify(sent)],
  );
}

/** Everything in the library, for a device that starts from nothing: batches of ops. */
export async function* exportAll(db: Db, batchSize = 500): AsyncGenerator<Op[]> {
  const clocks = new Map<string, Map<string, number>>();
  const gone: Op[] = [];
  for (const d of await db.select<DirtyRow>(
    'SELECT tbl, pk, field, clock, gone FROM sync_fields',
  )) {
    if (d.gone === 1) {
      gone.push({ t: d.tbl, k: d.pk, c: d.clock, x: 1 });
      continue;
    }
    const id = `${d.tbl}\n${d.pk}`;
    const fields = clocks.get(id) ?? new Map<string, number>();
    fields.set(d.field, d.clock);
    clocks.set(id, fields);
  }
  for (let i = 0; i < gone.length; i += batchSize) yield gone.slice(i, i + batchSize);

  for (const table of SYNC_TABLES) {
    const columns = allColumns(table);
    let after = -1;
    for (;;) {
      const rows = await db.select(
        `SELECT rowid AS _rowid, ${columns.join(', ')} FROM ${table.name} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        [after, batchSize],
      );
      if (rows.length === 0) break;
      after = Number(rows[rows.length - 1]._rowid);
      yield rows.map((row) => {
        const pk = joinKey(table.key.map((c) => String(row[c])));
        const fields = clocks.get(`${table.name}\n${pk}`);
        return wholeRow(table, pk, row, fields?.get(ROW) ?? 0, fields);
      });
    }
  }

  const settings = await readSharedSettings(db);
  yield SHARED_SETTINGS.filter((key) => settings[key] !== undefined).map((key) =>
    settingOp(key, clocks.get(`${SETTINGS_TABLE}\n${key}`)?.get('value') ?? 0, settings),
  );
}
