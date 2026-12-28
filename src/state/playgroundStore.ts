import { create } from 'zustand';
import type { DbRow, Platform } from '@/platform/types';
import { rowToInk, rowToNotebook, rowToSeries, rowToSeriesPart } from '@/db/rowMapping';
import type { RowTable, RowTypes } from '@/db/rowTables';

/** Series, their parts, notebooks, and the writing on the space that is open (Patch 4). Rows are
 * only changed through `createRowsCommand`. */
interface PlaygroundState {
  series: Map<string, RowTypes['series']>;
  series_parts: Map<string, RowTypes['series_parts']>;
  notebooks: Map<string, RowTypes['notebooks']>;
  ink: Map<string, RowTypes['ink']>;
  /** The board that `ink` belongs to. */
  inkBoardId: string | null;
}

export const usePlaygroundStore = create<PlaygroundState>(() => ({
  series: new Map(),
  series_parts: new Map(),
  notebooks: new Map(),
  ink: new Map(),
  inkBoardId: null,
}));

function byAge(a: RowTypes['ink'], b: RowTypes['ink']): number {
  const [x, y] = a.createdAt === b.createdAt ? [a.id, b.id] : [a.createdAt, b.createdAt];
  return x < y ? -1 : 1;
}

export function applyRows<T extends RowTable>(
  table: T,
  rows: { id: string; row: RowTypes[T] | null }[],
): void {
  usePlaygroundStore.setState((state) => {
    const next = new Map<string, unknown>(state[table]);
    for (const { id, row } of rows) {
      if (row) next.set(id, row);
      else next.delete(id);
    }
    // Older writing is under newer writing, also when undo or the eraser puts it back.
    if (table === 'ink')
      return {
        ink: new Map([...(next as PlaygroundState['ink'])].sort(([, a], [, b]) => byAge(a, b))),
      };
    return { [table]: next };
  });
}

const byId = <R extends { id: string }>(rows: DbRow[], map: (row: DbRow) => R): Map<string, R> =>
  new Map(rows.map((r) => map(r)).map((r) => [r.id, r]));

type HasDb = Pick<Platform, 'db'>;

export async function loadPlayground(platform: HasDb): Promise<void> {
  const [series, parts, notebooks] = await Promise.all([
    platform.db.select<DbRow>('SELECT * FROM series'),
    platform.db.select<DbRow>('SELECT * FROM series_parts'),
    platform.db.select<DbRow>('SELECT * FROM notebooks'),
  ]);
  usePlaygroundStore.setState({
    series: byId(series, rowToSeries),
    series_parts: byId(parts, rowToSeriesPart),
    notebooks: byId(notebooks, rowToNotebook),
  });
}

export async function loadInk(platform: HasDb, boardId: string): Promise<void> {
  const rows = await platform.db.select<DbRow>(
    'SELECT * FROM ink WHERE board_id = ? ORDER BY created_at, id',
    [boardId],
  );
  usePlaygroundStore.setState({ ink: byId(rows, rowToInk), inkBoardId: boardId });
}
