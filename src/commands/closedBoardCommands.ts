import type { DbRow, Platform } from '@/platform/types';
import { rowToPlacement } from '@/db/rowMapping';
import { PLACEHOLDER_SIZE } from '@/features/import/fitPlacements';
import { fontCollectionRows, fontCollectionSize } from '@/lib/fontCollection';
import { rectsIntersect, unionRects } from '@/lib/geometry';
import { findFreeSpot } from '@/lib/packing';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { Placement } from '@/state/types';
import type { Command } from './types';

/** Putting an item on a board, or taking it off, while another space is open (the phone's item
 * page). `boardCommands.ts` does the same for the space on screen, whose placements are in the
 * store; here they are read from the database. */

function isOpen(boardId: string): boolean {
  return useBoardStore.getState().currentBoardId === boardId;
}

async function insert(platform: Platform, placements: Placement[]): Promise<void> {
  for (const p of placements) if (isOpen(p.boardId)) useLibraryStore.getState().upsertPlacement(p);
  await platform.db.batch(
    placements.map((p) => ({
      sql: `INSERT OR REPLACE INTO placements
              (board_id, item_id, x, y, w, h, z, crop_x, crop_y, parent_id, added_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        p.boardId,
        p.itemId,
        p.x,
        p.y,
        p.w,
        p.h,
        p.z,
        p.cropX,
        p.cropY,
        p.parentId,
        p.addedAt,
      ],
    })),
  );
}

async function remove(platform: Platform, placements: Placement[]): Promise<void> {
  for (const p of placements)
    if (isOpen(p.boardId)) useLibraryStore.getState().removePlacements([p.itemId]);
  await platform.db.batch(
    placements.map((p) => ({
      sql: 'DELETE FROM placements WHERE board_id = ? AND item_id = ?',
      params: [p.boardId, p.itemId],
    })),
  );
}

export async function createPutOnBoardCommand(
  platform: Platform,
  boardId: string,
  itemId: string,
): Promise<Command> {
  const rows = await platform.db.select<DbRow>('SELECT * FROM placements WHERE board_id = ?', [
    boardId,
  ]);
  const there = rows.map(rowToPlacement);
  const item = useLibraryStore.getState().items.get(itemId);
  const members = item?.fontCollection?.ids ?? [];
  const aspect = item?.width && item.height ? item.width / item.height : 1;
  const size = item?.fontCollection
    ? fontCollectionSize(members.length)
    : { w: PLACEHOLDER_SIZE * Math.min(1, aspect), h: PLACEHOLDER_SIZE / Math.max(1, aspect) };
  const bounds = unionRects(there);
  const centre = bounds
    ? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }
    : { x: 0, y: 0 };
  const spot = findFreeSpot(centre, size, (rect) => there.some((p) => rectsIntersect(rect, p)));
  const placement: Placement = {
    boardId,
    itemId,
    ...spot,
    ...size,
    z: Math.max(-1, ...there.map((p) => p.z)) + 1,
    frameId: null,
    cropX: null,
    cropY: null,
    parentId: null,
    addedAt: new Date().toISOString(),
  };
  const onBoard = new Set(there.map((p) => p.itemId));
  const memberRows = fontCollectionRows(members.length, placement);
  const all = [
    placement,
    // A type collection brings its families along, as on the map.
    ...members
      .map((id, i) => ({ ...placement, itemId: id, ...memberRows[i], parentId: itemId }))
      .filter((p) => !onBoard.has(p.itemId)),
  ];
  return {
    label: 'Add to board',
    do: () => insert(platform, all),
    undo: () => remove(platform, all),
  };
}

export async function createTakeOffBoardCommand(
  platform: Platform,
  boardId: string,
  itemId: string,
): Promise<Command> {
  const rows = await platform.db.select<DbRow>(
    'SELECT * FROM placements WHERE board_id = ?1 AND (item_id = ?2 OR parent_id = ?2)',
    [boardId, itemId],
  );
  const placements = rows.map(rowToPlacement);
  return {
    label: 'Remove from board',
    do: () => remove(platform, placements),
    undo: () => insert(platform, placements),
  };
}
