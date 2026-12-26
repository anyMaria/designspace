import type { DbRow, Platform } from '@/platform/types';
import { rowToPlacement } from '@/db/rowMapping';
import { isInLibrary } from '@/lib/boardScope';
import { rectsIntersect, type Rect } from '@/lib/geometry';
import { findFreeSpot } from '@/lib/packing';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { Item, Placement } from '@/state/types';
import { createRemoveFromBoardCommand } from './boardCommands';
import { createCompositeCommand } from './composite';
import { createTrashCommand } from './itemCommands';
import type { Command } from './types';

/** Items that live on one board only, and moving them in and out of the library. */

interface Change {
  itemId: string;
  before: string | null;
  after: string | null;
  /** Its place on the Library map: added on the way in, taken away on the way out. */
  placement: Placement | null;
}

async function apply(platform: Platform, changes: Change[], forward: boolean): Promise<void> {
  const store = useLibraryStore.getState();
  await platform.db.batch(
    changes.flatMap(({ itemId, before, after, placement: p }) => {
      const origin = forward ? after : before;
      const move = {
        sql: 'UPDATE items SET origin_board_id = ? WHERE id = ?',
        params: [origin, itemId],
      };
      if (!p) return [move];
      if (origin)
        return [
          move,
          {
            sql: 'DELETE FROM placements WHERE board_id = ? AND item_id = ?',
            params: [p.boardId, itemId],
          },
        ];
      return [
        move,
        {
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
        },
      ];
    }),
  );
  const openBoard = useBoardStore.getState().currentBoardId;
  for (const { itemId, before, after, placement } of changes) {
    const origin = forward ? after : before;
    const item = useLibraryStore.getState().items.get(itemId);
    if (item) store.upsertItem({ ...item, originBoardId: origin });
    if (!placement || placement.boardId !== openBoard) continue;
    if (origin) store.removePlacements([itemId]);
    else store.upsertPlacement(placement);
  }
}

async function libraryPlacements(platform: Platform, libraryId: string): Promise<Placement[]> {
  const rows = await platform.db.select<DbRow>('SELECT * FROM placements WHERE board_id = ?', [
    libraryId,
  ]);
  return rows.map(rowToPlacement);
}

/** "Add to Library": what is only on a board also gets a place on the Library map. */
export async function createAddToLibraryCommand(
  platform: Platform,
  libraryId: string,
  itemIds: string[],
  near: { x: number; y: number } = { x: 0, y: 0 },
): Promise<Command> {
  const there = await libraryPlacements(platform, libraryId);
  const known = new Map(there.map((p) => [p.itemId, p]));
  const taken: Rect[] = [...there];
  let z = Math.max(-1, ...there.map((p) => p.z)) + 1;
  const { items, placements } = useLibraryStore.getState();
  const changes: Change[] = [];
  for (const id of itemIds) {
    const item = items.get(id);
    if (!item || isInLibrary(item)) continue;
    let placement = known.get(id);
    if (!placement) {
      const size = sizeOf(item, placements.get(id));
      const spot = findFreeSpot(near, size, (rect) => taken.some((p) => rectsIntersect(rect, p)));
      placement = {
        boardId: libraryId,
        itemId: id,
        ...spot,
        ...size,
        z: z++,
        frameId: null,
        cropX: null,
        cropY: null,
        parentId: null,
        addedAt: new Date().toISOString(),
      };
      taken.push(placement);
    }
    changes.push({ itemId: id, before: item.originBoardId ?? null, after: null, placement });
  }
  return {
    label: 'Add to Library',
    do: () => apply(platform, changes, true),
    undo: () => apply(platform, changes, false),
  };
}

function sizeOf(item: Item, here: Placement | undefined): { w: number; h: number } {
  if (here) return { w: here.w, h: here.h };
  const aspect = item.width && item.height ? item.width / item.height : 1;
  return { w: 320 * Math.min(1, aspect), h: 320 / Math.max(1, aspect) };
}

/** "Keep only on this board": takes items off the Library map, not off the board. */
export async function createKeepOnBoardOnlyCommand(
  platform: Platform,
  libraryId: string,
  boardId: string,
  itemIds: string[],
): Promise<Command> {
  const known = new Map(
    (await libraryPlacements(platform, libraryId)).map((p) => [p.itemId, p] as const),
  );
  const { items } = useLibraryStore.getState();
  const changes = itemIds.flatMap((id): Change[] => {
    const item = items.get(id);
    if (!item || !isInLibrary(item)) return [];
    return [{ itemId: id, before: null, after: boardId, placement: known.get(id) ?? null }];
  });
  return {
    label: 'Keep only on this board',
    do: () => apply(platform, changes, true),
    undo: () => apply(platform, changes, false),
  };
}

/** "Remove from board" for a selection: the library's items only leave the board. What is nowhere
 * else goes to the Trash, or it could never be found again. */
export function createTakeAwayFromBoardCommand(
  platform: Platform,
  boardId: string,
  itemIds: string[],
): { command: Command; removed: number; trashed: number } {
  const { items } = useLibraryStore.getState();
  const trash = itemIds.filter((id) => items.get(id)?.originBoardId === boardId);
  const remove = itemIds.filter((id) => !trash.includes(id));
  const parts: Command[] = [];
  if (remove.length > 0) parts.push(createRemoveFromBoardCommand(platform, boardId, remove));
  if (trash.length > 0) parts.push(createTrashCommand(platform, trash));
  return {
    command: parts.length === 1 ? parts[0] : createCompositeCommand('Remove from board', parts),
    removed: remove.length,
    trashed: trash.length,
  };
}
