import type { DbRow, DbStatement, Platform } from '@/platform/types';
import { newId } from '@/lib/ids';
import { noteGeometry } from '@/design/tokens';
import { en } from '@/i18n/en';
import { readRows, type Op, type Value } from './ops';
import { remoteFilePath } from './paths';
import { ROW, SETTINGS_TABLE, splitKey, TABLE_BY_NAME, type SyncTable } from './schema';

/** Merging other devices' changes into this device's database.
 *
 * The rules, the same on every device, so they all end up with the same library:
 *  - each field keeps its latest change;
 *  - a deleted row stays deleted, unless it was made again later;
 *  - two tags with the same name (or two identical connections) made on two devices become one;
 *  - a note's text changed on two devices at once is never lost: the older version becomes a note
 *    of its own.
 *
 * A device must read everything before it may send, so the shared log never disagrees with itself:
 * a clash is always between the log and this device's own unsent changes. This device settles it,
 * as an ordinary change of its own that the others then receive like any other. */

type Db = Platform['db'];

export interface MergeResult {
  /** Keys of the rows that changed, by table, so the stores can be refreshed. */
  changed: Map<string, Set<string>>;
  /** How many texts were kept as a second note. */
  copies: number;
}

export interface MergeOptions {
  /** These are this device's own unsent changes, put back after starting over. */
  asLocal?: boolean;
  /** Read again after an update of the app: what the old version left out is filled in, also when
   * the change itself is one that this device has. */
  again?: boolean;
}

interface RowState {
  exists: boolean;
  gone: boolean;
  clock: number;
  fields: Map<string, number>;
  dirty: Set<string>;
}

interface FieldRow extends DbRow {
  tbl: string;
  pk: string;
  field: string;
  clock: number;
  dirty: number;
  gone: number;
}

/** The texts that are worth keeping twice: field, and the column with the plain text. */
const TEXT_FIELDS: Record<string, number> = { body: 1, description: 1 };

const rowId = (t: string, k: string): string => `${t}\n${k}`;

export async function mergeOps(
  db: Db,
  incoming: Op[],
  options: MergeOptions = {},
): Promise<MergeResult> {
  const merge = new Merge(db, options);
  await merge.load(incoming);
  for (const op of merge.ops) merge.apply(op);
  return merge.commit();
}

class Merge {
  ops: Op[] = [];
  private db: Db;
  private asLocal: boolean;
  private again: boolean;
  private rows = new Map<string, RowState>();
  private parents = new Map<string, Set<string>>();
  private localTexts = new Map<string, DbRow>();
  /** Every tag's facet and normalized name, as they will be after this batch. */
  private terms = new Map<string, [string, string]>();
  private renamedTerms = new Set<string>();
  private pairs = new Map<string, string>();
  private statements: DbStatement[] = [];
  private before: DbStatement[] = [];
  private after: DbStatement[] = [];
  private marks = new Map<string, [string, string, string, number, number]>();
  private changed = new Map<string, Set<string>>();
  private copies = 0;
  private maxClock = 0;

  constructor(db: Db, options: MergeOptions) {
    this.db = db;
    this.asLocal = options.asLocal ?? false;
    this.again = options.again ?? false;
  }

  async load(incoming: Op[]): Promise<void> {
    this.ops = incoming;

    const byTable = new Map<string, string[]>();
    for (const op of this.ops) byTable.set(op.t, [...(byTable.get(op.t) ?? []), op.k]);
    for (const [t, keys] of byTable) {
      for (const k of keys)
        this.rows.set(rowId(t, k), {
          exists: false,
          gone: false,
          clock: 0,
          fields: new Map(),
          dirty: new Set(),
        });
      const table = TABLE_BY_NAME.get(t);
      if (table)
        for (const k of (await readRows(this.db, table, keys, table.key)).keys())
          this.state(t, k).exists = true;
      else for (const k of keys) this.state(t, k).exists = true; // a setting always exists
      for (const f of await this.db.select<FieldRow>(
        `SELECT s.* FROM json_each(?) j JOIN sync_fields s ON s.tbl = ? AND s.pk = j.value`,
        [JSON.stringify(keys), t],
      )) {
        const state = this.state(t, f.pk);
        if (f.field === ROW) {
          state.clock = f.clock;
          state.gone = f.gone === 1;
        } else state.fields.set(f.field, f.clock);
        if (f.dirty === 1) state.dirty.add(f.field);
      }
    }
    await this.loadParents();
    await this.loadTexts();
    if (byTable.has('terms'))
      for (const r of await this.db.select('SELECT id, facet, name_norm FROM terms'))
        this.terms.set(String(r.id), [String(r.facet), String(r.name_norm)]);
    if (byTable.has('manual_connections'))
      for (const r of await this.db.select('SELECT id, from_id, to_id FROM manual_connections'))
        this.pairs.set(`${String(r.from_id)}|${String(r.to_id)}`, String(r.id));
  }

  private async loadParents(): Promise<void> {
    const wanted = new Map<string, Set<string>>();
    for (const op of this.ops) {
      const table = TABLE_BY_NAME.get(op.t);
      if (!table || op.x) continue;
      const values = opColumns(table, op);
      for (const parent of table.parents) {
        const id = values.get(parent.column);
        if (typeof id !== 'string') continue;
        const set = wanted.get(parent.table) ?? new Set();
        set.add(id);
        wanted.set(parent.table, set);
      }
    }
    for (const [name, ids] of wanted) {
      const table = TABLE_BY_NAME.get(name);
      if (table)
        this.parents.set(name, new Set((await readRows(this.db, table, [...ids], ['id'])).keys()));
    }
  }

  private async loadTexts(): Promise<void> {
    const table = TABLE_BY_NAME.get('items');
    const keys = this.ops
      .filter((op) => op.t === 'items' && op.f)
      .filter((op) => Object.keys(TEXT_FIELDS).some((f) => this.isDirty('items', op.k, f)))
      .map((op) => op.k);
    if (table && keys.length > 0)
      this.localTexts = await readRows(this.db, table, keys, [
        'id',
        ...Object.keys(TEXT_FIELDS).flatMap((f) => table.fields[f]),
      ]);
  }

  private state(t: string, k: string): RowState {
    const state = this.rows.get(rowId(t, k));
    if (!state) throw new Error(`Sync: ${t} ${k} was not loaded`);
    return state;
  }

  private isDirty(t: string, k: string, field: string): boolean {
    const { dirty } = this.state(t, k);
    return dirty.has(field) || dirty.has(ROW);
  }

  private note(t: string, k: string): void {
    const set = this.changed.get(t) ?? new Set();
    set.add(k);
    this.changed.set(t, set);
  }

  private mark(t: string, k: string, field: string, clock: number, gone = 0): void {
    this.maxClock = Math.max(this.maxClock, clock);
    this.marks.set(`${rowId(t, k)}\n${field}`, [t, k, field, clock, gone]);
  }

  apply(op: Op): void {
    if (op.t === SETTINGS_TABLE) return this.applySetting(op);
    const table = TABLE_BY_NAME.get(op.t);
    if (!table) return; // from a newer version of the app
    const state = this.state(op.t, op.k);
    if (op.x) this.remove(table, op, state);
    else if (op.c !== undefined && !state.exists) this.insert(table, op, op.c, state);
    else if (state.exists) this.update(table, op, state);
  }

  private remove(table: SyncTable, op: Op, state: RowState): void {
    const clock = op.c ?? 0;
    if (clock <= state.clock) return; // made again later
    if (state.exists) {
      if (table.name === 'boards')
        this.statements.push({
          sql: 'UPDATE items SET origin_board_id = NULL WHERE origin_board_id = ?',
          params: [op.k],
        });
      this.statements.push({
        sql: `DELETE FROM ${table.name} WHERE ${whereKey(table)}`,
        params: splitKey(op.k),
      });
      this.note(op.t, op.k);
    }
    this.statements.push({
      sql: 'DELETE FROM sync_fields WHERE tbl = ? AND pk = ?',
      params: [op.t, op.k],
    });
    state.exists = false;
    state.gone = true;
    state.clock = clock;
    state.fields.clear();
    state.dirty.clear();
    this.parents.get(op.t)?.delete(op.k);
    this.terms.delete(op.k);
    this.renamedTerms.delete(op.k);
    for (const [pair, id] of this.pairs) if (id === op.k) this.pairs.delete(pair);
    this.mark(op.t, op.k, ROW, clock, 1);
  }

  private insert(table: SyncTable, op: Op, clock: number, state: RowState): void {
    if (state.gone && clock <= state.clock) return; // deleted later
    const values = opColumns(table, op);
    for (const parent of table.parents) {
      const id = values.get(parent.column);
      if (id === null || id === undefined || this.hasParent(parent.table, String(id))) continue;
      if (parent.whenMissing === 'skip') return;
      values.set(parent.column, null);
    }
    if (table.name === 'manual_connections' && !this.claimPair(op.k, values)) return;
    if (table.name === 'terms') this.renameTerm(op.k, values);
    if (table.name === 'font_files')
      values.set(
        'file_path',
        remoteFilePath(String(values.get('file_hash')), String(values.get('file_name'))),
      );

    const columns = [...values.keys()];
    this.statements.push({
      sql: `INSERT INTO ${table.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      params: [...values.values()],
    });
    state.exists = true;
    state.gone = false;
    state.clock = clock;
    state.fields.clear();
    this.parents.get(op.t)?.add(op.k);
    if (clock > 0) this.mark(op.t, op.k, ROW, clock);
    for (const [field, [at]] of Object.entries(op.f ?? {}))
      if (at > clock) {
        state.fields.set(field, at);
        this.mark(op.t, op.k, field, at);
      }
    this.note(op.t, op.k);
  }

  private update(table: SyncTable, op: Op, state: RowState): void {
    const set = new Map<string, Value>();
    for (const [field, [at, ...values]] of Object.entries(op.f ?? {})) {
      const columns = table.fields[field];
      if (!columns) continue;
      const mine = state.fields.get(field) ?? state.clock;
      if (at === mine && !this.again) continue;
      const wins = at >= mine;
      if (at !== mine && table.name === 'items' && field in TEXT_FIELDS && !this.asLocal)
        this.keepBothTexts(op.k, field, values, wins);
      if (!wins) continue;
      columns.forEach((c, i) => set.set(c, values[i] ?? null));
      state.fields.set(field, at);
      state.dirty.delete(field);
      this.mark(op.t, op.k, field, at);
    }
    if (op.c !== undefined && op.c > state.clock) {
      // Made again elsewhere (an undo): it's the same row, only its clock moves on.
      for (const field of Object.keys(table.fields))
        if (!state.fields.has(field)) {
          state.fields.set(field, state.clock);
          if (state.clock > 0) this.mark(op.t, op.k, field, state.clock);
        }
      state.clock = op.c;
      this.mark(op.t, op.k, ROW, op.c);
    }
    if (set.size === 0) return;
    for (const parent of table.parents) {
      const id = set.get(parent.column);
      if (id === null || id === undefined || this.hasParent(parent.table, String(id))) continue;
      if (parent.whenMissing === 'null') set.set(parent.column, null);
      else set.delete(parent.column);
    }
    if (table.name === 'terms' && set.has('name_norm')) this.renameTerm(op.k, set);
    if (set.size > 0)
      this.statements.push({
        sql: `UPDATE ${table.name} SET ${[...set.keys()].map((c) => `${c} = ?`).join(', ')} WHERE ${whereKey(table)}`,
        params: [...set.values(), ...splitKey(op.k)],
      });
    this.note(op.t, op.k);
  }

  private hasParent(table: string, id: string): boolean {
    return this.parents.get(table)?.has(id) ?? false;
  }

  private applySetting(op: Op): void {
    const entry = op.f?.value;
    if (!entry || !/^\w+$/.test(op.k)) return;
    const [at, value] = entry;
    const state = this.state(op.t, op.k);
    const known = state.fields.has('value');
    if (known && at <= (state.fields.get('value') ?? 0)) return;
    this.statements.push(
      {
        sql: "INSERT INTO meta (key, value) VALUES ('settings', '{}') ON CONFLICT (key) DO NOTHING",
      },
      value === null
        ? {
            sql: `UPDATE meta SET value = json_remove(value, '$.${op.k}') WHERE key = 'settings'`,
          }
        : {
            sql: `UPDATE meta SET value = json_set(value, '$.${op.k}', json(?)) WHERE key = 'settings'`,
            params: [value],
          },
    );
    state.fields.set('value', at);
    if (at > 0) this.mark(op.t, op.k, 'value', at);
    this.note(op.t, op.k);
  }

  // ---------------------------------------------------------------------------- Tags

  /** Names are swapped and freed within a batch, so each tag first gets a name of its own that
   * nothing else can have; `settleTerms` gives them their real names at the end. */
  private renameTerm(id: string, values: Map<string, Value>): void {
    this.terms.set(id, [String(values.get('facet')), String(values.get('name_norm'))]);
    this.renamedTerms.add(id);
    values.set('name_norm', `~${id}`);
  }

  private settleTerms(): void {
    if (this.renamedTerms.size === 0) return;
    const byName = new Map<string, string[]>();
    for (const [id, [facet, norm]] of this.terms)
      byName.set(`${facet}\n${norm}`, [...(byName.get(`${facet}\n${norm}`) ?? []), id]);
    const lost = new Set<string>();
    for (const ids of byName.values()) {
      if (ids.length < 2 || !ids.some((id) => this.renamedTerms.has(id))) continue;
      // The shared library's tag stays; this device's own joins it.
      const shared = (id: string) => this.renamedTerms.has(id) !== this.asLocal;
      const [winner, ...losers] = ids.sort(
        (a, b) => Number(shared(b)) - Number(shared(a)) || (a < b ? -1 : 1),
      );
      for (const loser of losers) {
        lost.add(loser);
        this.joinTerm(loser, winner);
      }
    }
    for (const id of this.renamedTerms) {
      const name = this.terms.get(id);
      if (name && !lost.has(id))
        this.statements.push({
          sql: 'UPDATE terms SET name_norm = ? WHERE id = ?',
          params: [name[1], id],
        });
    }
  }

  private joinTerm(from: string, to: string): void {
    // Out of the way first; the real change comes after, noted like anything the owner does.
    this.before.push({
      sql: 'UPDATE terms SET name_norm = ? WHERE id = ?',
      params: [`~${from}`, from],
    });
    this.after.push(
      {
        sql: `INSERT OR IGNORE INTO item_terms (item_id, term_id, via, added_at)
              SELECT item_id, ?1, via, added_at FROM item_terms WHERE term_id = ?2`,
        params: [to, from],
      },
      { sql: 'DELETE FROM terms WHERE id = ?', params: [from] },
    );
    this.note('terms', from);
    this.note('terms', to);
  }

  /** Returns false when an identical connection is already there and stays. */
  private claimPair(id: string, values: Map<string, Value>): boolean {
    const pair = `${String(values.get('from_id'))}|${String(values.get('to_id'))}`;
    const other = this.pairs.get(pair);
    if (other && other !== id) {
      if (this.asLocal) return false;
      // This device's own, unsent: a deletion nobody needs to hear about.
      this.statements.push(
        { sql: 'DELETE FROM manual_connections WHERE id = ?', params: [other] },
        {
          sql: "DELETE FROM sync_fields WHERE tbl = 'manual_connections' AND pk = ?",
          params: [other],
        },
      );
      this.note('manual_connections', other);
    }
    this.pairs.set(pair, id);
    return true;
  }

  // --------------------------------------------------------------------- Texts, twice

  /** This device has a version of the text that nobody else has seen, and here comes another. The
   * device that notices makes the copy; as a new note, it then reaches the others by itself. */
  private keepBothTexts(itemId: string, field: string, theirs: Value[], theyWin: boolean): void {
    if (!this.isDirty('items', itemId, field)) return;
    const row = this.localTexts.get(itemId);
    const columns = TABLE_BY_NAME.get('items')?.fields[field];
    if (!row || !columns) return;
    const mine = columns.map((c) => row[c] as Value);
    const textAt = TEXT_FIELDS[field];
    const loser = theyWin ? mine : theirs;
    const text = String(loser[textAt] ?? '').trim();
    if (text === '' || text === String((theyWin ? theirs : mine)[textAt] ?? '').trim()) return;

    const id = newId();
    const now = new Date().toISOString();
    this.after.push(
      {
        sql: `INSERT INTO items (id, kind, title, status, derived_v, sorted_at, created_at, updated_at,
                body, body_text, color, origin_board_id, notebook_id, page_sort)
              SELECT ?1, 'note', ?2, 'ok', 0, ?3, ?3, ?3, ?4, ?5,
                CASE WHEN kind = 'note' THEN color ELSE 'cream' END, origin_board_id, notebook_id,
                page_sort
              FROM items WHERE id = ?6`,
        params: [id, en.sync.otherVersion, now, loser[0], loser[textAt], itemId],
      },
      {
        sql: `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
              SELECT p.board_id, ?1, p.x + 40, p.y + 40,
                CASE WHEN i.kind = 'note' THEN p.w ELSE ?2 END,
                CASE WHEN i.kind = 'note' THEN p.h ELSE ?3 END, p.z + 1, ?4
              FROM placements p JOIN items i ON i.id = p.item_id WHERE p.item_id = ?5`,
        params: [id, noteGeometry.defaultW, noteGeometry.defaultH, now, itemId],
      },
    );
    this.note('items', id);
    this.copies++;
  }

  // ---------------------------------------------------------------------------- Commit

  async commit(): Promise<MergeResult> {
    this.settleTerms();
    const result = { changed: this.changed, copies: this.copies };
    if (this.statements.length === 0 && this.marks.size === 0 && this.after.length === 0)
      return result;
    await this.db.batch([
      { sql: 'UPDATE sync_state SET capture = 0' },
      ...this.before,
      ...this.statements,
      {
        sql: `INSERT INTO sync_fields (tbl, pk, field, clock, gone, dirty)
              SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'),
                json_extract(value, '$[2]'), json_extract(value, '$[3]'),
                json_extract(value, '$[4]'), ?2 FROM json_each(?1) WHERE true
              ON CONFLICT (tbl, pk, field) DO UPDATE SET
                clock = excluded.clock, gone = excluded.gone, dirty = excluded.dirty`,
        params: [JSON.stringify([...this.marks.values()]), this.asLocal ? 1 : 0],
      },
      {
        sql: 'UPDATE sync_state SET last_ms = MAX(last_ms, ?), capture = 1',
        params: [Math.floor(this.maxClock / 1000)],
      },
      ...this.after,
    ]);
    return result;
  }
}

function whereKey(table: SyncTable): string {
  return table.key.map((c) => `${c} = ?`).join(' AND ');
}

/** Column → value, for everything an op carries. Columns this version doesn't know are left out. */
function opColumns(table: SyncTable, op: Op): Map<string, Value> {
  const values = new Map<string, Value>();
  splitKey(op.k).forEach((part, i) => values.set(table.key[i], part));
  op.s?.forEach((v, i) => {
    if (table.fixed[i]) values.set(table.fixed[i], v);
  });
  for (const [field, [, ...fieldValues]] of Object.entries(op.f ?? {}))
    table.fields[field]?.forEach((c, i) => {
      if (fieldValues[i] !== undefined) values.set(c, fieldValues[i]);
    });
  return values;
}

/** Empties the synced tables, to start again from another library's snapshot. */
export function wipeStatements(): DbStatement[] {
  const tables = [...TABLE_BY_NAME.keys()].reverse();
  return [
    { sql: 'UPDATE sync_state SET capture = 0' },
    { sql: 'UPDATE items SET origin_board_id = NULL' },
    ...tables.map((t) => ({ sql: `DELETE FROM ${t}` })),
    { sql: 'DELETE FROM sync_fields' },
  ];
}
