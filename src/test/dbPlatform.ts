import type { Platform } from '@/platform/types';
import { rowToItem, rowToPlacement } from '@/db/rowMapping';
import { useBoardStore } from '@/state/boardStore';
import { loadBoards } from '@/state/loadBoards';
import { useLibraryStore } from '@/state/libraryStore';
import { installGate } from '@/sync/gate';
import { migratedDb } from './migratedDb';

type Row = Record<string, unknown>;

export interface DbPlatform {
  platform: Platform;
  select: (sql: string, params?: unknown[]) => Row[];
  run: (sql: string, params?: unknown[]) => void;
  /** Loads a space into the stores, as switching to it does. */
  open: (boardId: string) => void;
}

/** A platform on a real, empty, in-memory database with a Library ('lib') and a board ('b'). */
export async function dbPlatform(): Promise<DbPlatform> {
  const db = await migratedDb();
  const select = (sql: string, params: unknown[] = []): Row[] => {
    const statement = db.prepare(sql, params as never);
    const rows: Row[] = [];
    while (statement.step()) rows.push(statement.getAsObject());
    statement.free();
    return rows;
  };
  const run = (sql: string, params: unknown[] = []): void => void db.run(sql, params as never);
  for (const [id, kind] of [
    ['lib', 'library'],
    ['b', 'board'],
  ])
    run(
      `INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?1, ?2, ?1, 'now', 'now')`,
      [id, kind],
    );
  const open = (boardId: string): void => {
    useBoardStore.setState({ currentBoardId: boardId });
    useLibraryStore.setState({ libraryBoardId: 'lib' });
    useLibraryStore.getState().loadAll(
      select('SELECT * FROM items WHERE deleted_at IS NULL').map((r) => rowToItem(r as never)),
      select('SELECT * FROM placements WHERE board_id = ?', [boardId]).map((r) =>
        rowToPlacement(r as never),
      ),
    );
  };
  const platform = installGate({
    kind: 'tauri',
    db: {
      select: (sql: string, params?: unknown[]) => Promise.resolve(select(sql, params)),
      execute: (sql: string, params?: unknown[]) => {
        run(sql, params);
        return Promise.resolve({ changes: 1 });
      },
      batch: (statements: { sql: string; params?: unknown[] }[]) => {
        for (const s of statements) run(s.sql, s.params);
        return Promise.resolve();
      },
    },
  } as unknown as Platform);
  await loadBoards(platform);
  open('lib');
  return { platform, select, run, open };
}
