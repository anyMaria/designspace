import { beforeEach, describe, expect, it } from 'vitest';
import type { Platform } from '@/platform/types';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { Item } from '@/state/types';
import { migratedDb } from '@/test/migratedDb';
import { createPutOnBoardCommand, createTakeOffBoardCommand } from './closedBoardCommands';

const NOW = '2026-12-25T00:00:00.000Z';
let platform: Platform;
let placed: (board: string) => { id: string; x: number; y: number; w: number; h: number }[];

beforeEach(async () => {
  const db = await migratedDb();
  for (const id of ['open', 'closed'])
    db.run('INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      'board',
      id,
      NOW,
      NOW,
    ]);
  for (const id of ['a', 'b'])
    db.run('INSERT INTO items (id, kind, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      'image',
      id,
      NOW,
      NOW,
    ]);
  const select = (sql: string, params: unknown[] = []): Record<string, unknown>[] => {
    const statement = db.prepare(sql, params as never);
    const rows = [];
    while (statement.step()) rows.push(statement.getAsObject());
    statement.free();
    return rows;
  };
  platform = {
    db: {
      select: (sql: string, params?: unknown[]) => Promise.resolve(select(sql, params)),
      batch: (statements: { sql: string; params?: unknown[] }[]) => {
        for (const s of statements) db.run(s.sql, s.params as never);
        return Promise.resolve();
      },
    },
  } as unknown as Platform;
  placed = (board) =>
    select('SELECT item_id AS id, x, y, w, h FROM placements WHERE board_id = ? ORDER BY item_id', [
      board,
    ]) as ReturnType<typeof placed>;
  const item = (id: string): Item => ({ id, kind: 'image', width: 200, height: 100 }) as Item;
  useLibraryStore.setState({
    items: new Map([
      ['a', item('a')],
      ['b', item('b')],
    ]),
    placements: new Map(),
  });
  useBoardStore.setState({ currentBoardId: 'open' });
});

describe('boards that are not on screen', () => {
  it('puts an item on a board without touching the open one, and takes it back', async () => {
    const command = await createPutOnBoardCommand(platform, 'closed', 'a');
    await command.do();
    expect(placed('closed')).toHaveLength(1);
    expect(placed('closed')[0].w).toBeCloseTo(placed('closed')[0].h * 2);
    expect(useLibraryStore.getState().placements.size).toBe(0);
    await command.undo();
    expect(placed('closed')).toEqual([]);
  });

  it('finds a free spot next to what is there', async () => {
    await (await createPutOnBoardCommand(platform, 'closed', 'a')).do();
    await (await createPutOnBoardCommand(platform, 'closed', 'b')).do();
    const [a, b] = placed('closed');
    const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    expect(apart).toBe(true);
  });

  it('shows the change when the board happens to be open', async () => {
    const command = await createPutOnBoardCommand(platform, 'open', 'a');
    await command.do();
    expect(useLibraryStore.getState().placements.has('a')).toBe(true);
  });

  it('takes an item off and undo puts it back where it was', async () => {
    await (await createPutOnBoardCommand(platform, 'closed', 'a')).do();
    const before = placed('closed');
    const command = await createTakeOffBoardCommand(platform, 'closed', 'a');
    await command.do();
    expect(placed('closed')).toEqual([]);
    await command.undo();
    expect(placed('closed')).toEqual(before);
  });
});
