import type { DbRow, Platform } from '@/platform/types';
import { rowToFontFile, rowToItem, rowToPlacement } from '@/db/rowMapping';
import { useBoardStore } from '@/state/boardStore';
import { useFontFilesStore } from '@/state/fontFilesStore';
import { useLibraryStore } from '@/state/libraryStore';
import { loadBoards } from '@/state/loadBoards';
import { loadLibraryItems, loadPlacementsForBoard } from '@/state/loadLibrary';
import { loadManualConnections } from '@/state/loadManualConnections';
import { loadSettings } from '@/state/loadSettings';
import { loadVocabulary } from '@/state/loadVocabulary';
import { loadInk, loadPlayground } from '@/state/playgroundStore';
import { switchSpace } from '@/features/boards/switchSpace';
import { gateOf } from './gate';

/** Shows on screen what a merge changed in the database, without disturbing what the owner is
 * doing: the open space, the camera and the selection stay. */

export type Changed = Map<string, Set<string>>;

export function addChanged(into: Changed, more: Changed): void {
  for (const [table, keys] of more) {
    const set = into.get(table) ?? new Set<string>();
    keys.forEach((k) => set.add(k));
    into.set(table, set);
  }
}

/** Up to here items are read one by one; above, the whole library is loaded again. */
const ONE_BY_ONE = 500;

export async function refreshItems(platform: Platform, ids: string[]): Promise<void> {
  const rows = await gateOf(platform).steady((db) =>
    db.select<DbRow>('SELECT * FROM items WHERE id IN (SELECT value FROM json_each(?))', [
      JSON.stringify(ids),
    ]),
  );
  const alive = rows.filter((r) => r.deleted_at === null).map(rowToItem);
  const aliveIds = new Set(alive.map((i) => i.id));
  const store = useLibraryStore.getState();
  const gone = ids.filter((id) => !aliveIds.has(id) && store.items.has(id));
  if (alive.length > 0) store.upsertItems(alive);
  if (gone.length > 0) store.removeItems(gone);
}

async function refreshPlacements(platform: Platform, boardId: string): Promise<void> {
  const rows = await gateOf(platform).steady((db) =>
    db.select<DbRow>(
      `SELECT p.* FROM placements p JOIN items i ON i.id = p.item_id
       WHERE p.board_id = ? AND i.deleted_at IS NULL`,
      [boardId],
    ),
  );
  if ((useBoardStore.getState().currentBoardId ?? boardId) !== boardId) return;
  useLibraryStore.getState().setPlacements(rows.map(rowToPlacement));
}

export async function refreshStores(platform: Platform, changed: Changed): Promise<void> {
  if (changed.size === 0) return;
  const { libraryBoardId } = useLibraryStore.getState();
  if (!libraryBoardId) return; // nothing is on screen yet

  if (changed.has('boards')) await loadBoards(platform);
  const { boards, currentBoardId } = useBoardStore.getState();
  let open = currentBoardId ?? libraryBoardId;
  const board = boards.get(open);
  if (open !== libraryBoardId && (!board || board.deletedAt)) {
    await switchSpace(platform, libraryBoardId);
    open = libraryBoardId;
  }

  const items = [...(changed.get('items') ?? [])];
  if (items.length > ONE_BY_ONE) await loadLibraryItems(platform, open);
  else {
    if (items.length > 0) await refreshItems(platform, items);
    const here = [...(changed.get('placements') ?? [])].some((k) => k.startsWith(`${open}|`));
    if (here || items.length > 0) await refreshPlacements(platform, open);
  }
  if (changed.has('font_files')) {
    const rows = await platform.db.select<DbRow>(
      'SELECT * FROM font_files WHERE deleted_at IS NULL',
    );
    useFontFilesStore.getState().loadAll(rows.map(rowToFontFile));
  }
  if (changed.has('terms') || changed.has('item_terms') || items.length > ONE_BY_ONE)
    await loadVocabulary(platform);
  if (changed.has('manual_connections')) await loadManualConnections(platform);
  if (changed.has('settings')) await loadSettings(platform);
  if (['series', 'series_parts', 'notebooks'].some((t) => changed.has(t)))
    await gateOf(platform).steady((db) => loadPlayground({ db }));
  if (changed.has('ink')) await gateOf(platform).steady((db) => loadInk({ db }, open));
}

/** Everything, after starting again from another library's data. */
export async function reloadStores(platform: Platform): Promise<void> {
  const [row] = await platform.db.select<{ id: string }>(
    "SELECT id FROM boards WHERE kind = 'library' LIMIT 1",
  );
  if (!row) return;
  await Promise.all([
    loadBoards(platform),
    loadVocabulary(platform),
    loadManualConnections(platform),
    loadSettings(platform),
    loadPlayground(platform),
    loadInk(platform, row.id),
  ]);
  await loadLibraryItems(platform, row.id);
  useLibraryStore.getState().setLibraryBoardId(row.id);
  useLibraryStore.getState().clearSelection();
  useBoardStore.getState().setCurrentBoardId(row.id);
  await loadPlacementsForBoard(platform, row.id);
}
