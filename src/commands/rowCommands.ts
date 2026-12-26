import type { DbStatement, Platform } from '@/platform/types';
import { ROW_COLUMNS, toDbValue, type RowTable, type RowTypes } from '@/db/rowTables';
import { applyRows, usePlaygroundStore } from '@/state/playgroundStore';
import type { Command } from './types';

/** `before: null` adds a row, `after: null` deletes it. */
export interface RowChange<T extends RowTable = RowTable> {
  table: T;
  id: string;
  before: RowTypes[T] | null;
  after: RowTypes[T] | null;
}

export function added<T extends RowTable>(table: T, row: RowTypes[T]): RowChange<T> {
  return { table, id: row.id, before: null, after: row };
}
export function removed<T extends RowTable>(table: T, row: RowTypes[T]): RowChange<T> {
  return { table, id: row.id, before: row, after: null };
}
/** Returns nothing when the row is gone. */
export function changed<T extends RowTable>(
  table: T,
  id: string,
  patch: Partial<RowTypes[T]>,
): RowChange<T>[] {
  const before = usePlaygroundStore.getState()[table].get(id) as RowTypes[T] | undefined;
  return before ? [{ table, id, before, after: { ...before, ...patch } }] : [];
}

function statementFor(
  { table, id }: RowChange,
  from: object | null,
  to: object | null,
): DbStatement | null {
  const columns = Object.entries(ROW_COLUMNS[table]);
  const value = (row: object, key: string): unknown => (row as Record<string, unknown>)[key];
  if (!to) return { sql: `DELETE FROM ${table} WHERE id = ?`, params: [id] };
  if (!from)
    return {
      sql: `INSERT INTO ${table} (${columns.map(([, c]) => c).join(', ')})
            VALUES (${columns.map(() => '?').join(', ')})`,
      params: columns.map(([key]) => toDbValue(value(to, key))),
    };
  // Only what changed, so another device's change to the rest is never undone here.
  const set = columns.filter(([key]) => toDbValue(value(from, key)) !== toDbValue(value(to, key)));
  if (set.length === 0) return null;
  return {
    sql: `UPDATE ${table} SET ${set.map(([, c]) => `${c} = ?`).join(', ')} WHERE id = ?`,
    params: [...set.map(([key]) => toDbValue(value(to, key))), id],
  };
}

/** Any change to series, parts, notebooks or writing, as one undo step. */
export function createRowsCommand(
  platform: Platform,
  label: string,
  changes: RowChange[],
): Command {
  async function run(list: RowChange[], back: boolean): Promise<void> {
    const statements: DbStatement[] = [];
    for (const change of list) {
      const from = back ? change.after : change.before;
      const to = back ? change.before : change.after;
      const current = usePlaygroundStore.getState()[change.table].get(change.id) ?? null;
      // Only the fields this command is about; the others may have changed since.
      const next =
        from && to && current
          ? {
              ...current,
              ...Object.fromEntries(
                Object.entries(to).filter(
                  ([key, v]) => toDbValue(v) !== toDbValue((from as never)[key]),
                ),
              ),
            }
          : to;
      const statement = statementFor(change, from, to);
      if (statement) statements.push(statement);
      if (change.table !== 'ink' || isOpen(change))
        applyRows(change.table, [{ id: change.id, row: next }]);
    }
    if (statements.length > 0) await platform.db.batch(statements);
  }
  const isOpen = (change: RowChange): boolean => {
    const row = (change.after ?? change.before) as RowTypes['ink'];
    return usePlaygroundStore.getState().inkBoardId === row.boardId;
  };
  return {
    label,
    do: () => run(changes, false),
    undo: () => run([...changes].reverse(), true),
  };
}
