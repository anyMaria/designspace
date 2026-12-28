import { beforeEach, describe, expect, it } from 'vitest';
import type { Platform } from '@/platform/types';
import { rowToItem, rowToPlacement } from '@/db/rowMapping';
import { belongsHere, isInLibrary } from '@/lib/boardScope';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { Board } from '@/state/types';
import { migratedDb } from '@/test/migratedDb';
import { createCreateBoardCommand } from './boardCommands';
import {
  createAddToLibraryCommand,
  createKeepOnBoardOnlyCommand,
  createTakeAwayFromBoardCommand,
} from './boardScopeCommands';

const NOW = '2026-12-25T00:00:00.000Z';
type Row = Record<string, unknown>;
let platform: Platform;
let select: (sql: string, params?: unknown[]) => Row[];

const libraryId = (): string =>
  String(select("SELECT id FROM boards WHERE kind = 'library'")[0].id);
const boardsOf = (item: string): unknown[] =>
  select('SELECT board_id FROM placements WHERE item_id = ?', [item]).map((r) => r.board_id);
const origin = (item: string): unknown =>
  select('SELECT origin_board_id AS o FROM items WHERE id = ?', [item])[0].o;

function open(boardId: string): void {
  useBoardStore.setState({ currentBoardId: boardId });
  useLibraryStore.getState().loadAll(
    select('SELECT * FROM items').map((r) => rowToItem(r as never)),
    select('SELECT * FROM placements WHERE board_id = ?', [boardId]).map((r) =>
      rowToPlacement(r as never),
    ),
  );
}

beforeEach(async () => {
  const db = await migratedDb();
  select = (sql, params = []) => {
    const statement = db.prepare(sql, params as never);
    const rows: Row[] = [];
    while (statement.step()) rows.push(statement.getAsObject());
    statement.free();
    return rows;
  };
  if (select("SELECT id FROM boards WHERE kind = 'library'").length === 0)
    db.run(
      `INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES ('lib', 'library', '', ?1, ?1)`,
      [NOW],
    );
  db.run(
    `INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES ('b', 'board', 'b', ?1, ?1)`,
    [NOW],
  );
  for (const [id, from] of [
    ['only-here', 'b'],
    ['shared', null],
  ])
    db.run(
      `INSERT INTO items (id, kind, title, origin_board_id, created_at, updated_at)
       VALUES (?1, 'image', ?1, ?2, ?3, ?3)`,
      [id, from, NOW],
    );
  const place = (board: string, item: string): void =>
    void db.run(
      `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
       VALUES (?, ?, 0, 0, 320, 200, 0, ?)`,
      [board, item, NOW],
    );
  place('b', 'only-here');
  place('b', 'shared');
  place(libraryId(), 'shared');
  platform = {
    db: {
      select: (sql: string, params?: unknown[]) => Promise.resolve(select(sql, params)),
      execute: (sql: string, params?: unknown[]) => {
        db.run(sql, params as never);
        return Promise.resolve({ changes: 1 });
      },
      batch: (statements: { sql: string; params?: unknown[] }[]) => {
        for (const s of statements) db.run(s.sql, s.params as never);
        return Promise.resolve();
      },
    },
  } as unknown as Platform;
  useLibraryStore.setState({ libraryBoardId: libraryId() });
  open('b');
});

describe('items of one board', () => {
  it('count on that board and not in the library', () => {
    const visible = (): string[] => {
      const { items, placements } = useLibraryStore.getState();
      return [...items.values()].filter((i) => belongsHere(i, placements)).map((i) => i.id);
    };
    expect(visible().sort()).toEqual(['only-here', 'shared']);
    open(libraryId());
    expect(visible()).toEqual(['shared']);
  });

  it('can be added to the library, next to what is there, and undone', async () => {
    const command = await createAddToLibraryCommand(platform, libraryId(), ['only-here', 'shared']);
    await command.do();
    expect(origin('only-here')).toBeNull();
    expect(boardsOf('only-here').sort()).toEqual(['b', libraryId()].sort());
    const places = select('SELECT x, y FROM placements WHERE board_id = ?', [libraryId()]);
    expect(places[0]).not.toEqual(places[1]);
    await command.undo();
    expect(origin('only-here')).toBe('b');
    expect(boardsOf('only-here')).toEqual(['b']);
    expect(boardsOf('shared')).toHaveLength(2);
  });

  it('can be taken out of the library again, and undo puts them back where they were', async () => {
    const before = select('SELECT * FROM placements WHERE item_id = ?', ['shared']);
    const command = await createKeepOnBoardOnlyCommand(platform, libraryId(), 'b', [
      'shared',
      'only-here',
    ]);
    await command.do();
    expect(boardsOf('shared')).toEqual(['b']);
    expect(isInLibrary(useLibraryStore.getState().items.get('shared')!)).toBe(false);
    expect(useLibraryStore.getState().placements.has('shared')).toBe(true);
    await command.undo();
    expect(origin('shared')).toBeNull();
    expect(boardsOf('shared')).toHaveLength(before.length);
    expect(origin('only-here')).toBe('b');
  });

  it('go to the Trash when removed from their board; library items stay', async () => {
    const { command, removed, trashed } = createTakeAwayFromBoardCommand(platform, 'b', [
      'only-here',
      'shared',
    ]);
    expect([removed, trashed]).toEqual([1, 1]);
    await command.do();
    const deleted = (id: string): unknown =>
      select('SELECT deleted_at AS d FROM items WHERE id = ?', [id])[0].d;
    expect(deleted('only-here')).not.toBeNull();
    expect(deleted('shared')).toBeNull();
    expect(boardsOf('shared')).toEqual([libraryId()]);
    await command.undo();
    expect(deleted('only-here')).toBeNull();
    expect(boardsOf('shared')).toHaveLength(2);
  });
});

describe('undoing "Create board"', () => {
  const boardRow = (board: Board): Row | undefined =>
    select('SELECT deleted_at FROM boards WHERE id = ?', [board.id])[0];

  it('removes an unused board', async () => {
    const { command, board } = createCreateBoardCommand(platform, 'New');
    await command.do();
    await command.undo();
    expect(boardRow(board)).toBeUndefined();
  });

  it('keeps the row while something still belongs to the board, so redo is complete', async () => {
    const { command, board } = createCreateBoardCommand(platform, 'New');
    await command.do();
    await platform.db.execute("UPDATE items SET origin_board_id = ? WHERE id = 'only-here'", [
      board.id,
    ]);
    await command.undo();
    expect(boardRow(board)?.deleted_at).not.toBeNull();
    await command.do();
    expect(boardRow(board)?.deleted_at).toBeNull();
    expect(origin('only-here')).toBe(board.id);
  });
});
