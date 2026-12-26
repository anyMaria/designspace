import type { DbRow, Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { rowToItem } from '@/db/rowMapping';
import { isRemotePath } from '@/sync/paths';
import { logger } from '@/lib/logger';

export const AUTO_PURGE_DAYS = 30;

/** Days left before auto-purge takes an item, for the Trash view's "Purges in N days" hint —
 * mirrors `purgeExpiredTrash`'s own cutoff math below so the two never disagree. */
export function daysUntilPurge(deletedAt: string): number {
  const purgeAt = new Date(deletedAt).getTime() + AUTO_PURGE_DAYS * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((purgeAt - Date.now()) / (24 * 60 * 60 * 1000)));
}

export async function listTrashedItems(platform: Platform): Promise<Item[]> {
  const rows = await platform.db.select<DbRow>(
    'SELECT * FROM items WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC',
  );
  return rows.map(rowToItem);
}

/** Permanently removes items: the original file (to the Recycle Bin on Windows — §5.4), its
 * cached derivatives, and the DB rows. Not a Command — there is no undo once the Recycle Bin is
 * the safety net, matching "Purging sends them to the Recycle Bin" (CLAUDE.md non-negotiables). */
export async function deleteForever(platform: Platform, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const rows = await platform.db.select<DbRow>(
    `SELECT id, file_path FROM items WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids,
  );
  // A font family keeps every one of its files in `font_files` (Patch 2 · F3): purge them all,
  // including the ones an undo of "add fonts to family" left marked deleted.
  const fontRows = await platform.db.select<DbRow>(
    `SELECT file_path FROM font_files WHERE item_id IN (${ids.map(() => '?').join(',')})`,
    ids,
  );
  const relPaths = [
    ...new Set(
      [...rows, ...fontRows]
        .map((r) => r.file_path as string | null)
        .filter((p): p is string => !!p && !isRemotePath(p)),
    ),
  ];

  if (relPaths.length > 0) {
    try {
      await platform.media.purge(relPaths);
    } catch (err) {
      logger.error('Purging original files failed', err);
    }
  }
  try {
    await platform.cache.delete(ids.flatMap((id) => [`t128/${id}`, `t512/${id}`, `trow/${id}`]));
  } catch (err) {
    logger.error('Purging cached derivatives failed', err);
  }

  await platform.db.batch([
    {
      sql: `DELETE FROM placements WHERE item_id IN (${ids.map(() => '?').join(',')})`,
      params: ids,
    },
    { sql: `DELETE FROM items WHERE id IN (${ids.map(() => '?').join(',')})`, params: ids },
  ]);
}

/** Auto-purge after 30 days (§5.4). Call once at startup, after the library is loaded. */
export async function purgeExpiredTrash(platform: Platform): Promise<void> {
  const cutoff = new Date(Date.now() - AUTO_PURGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const rows = await platform.db.select<DbRow>(
    'SELECT id FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?',
    [cutoff],
  );
  if (rows.length === 0) return;
  await deleteForever(
    platform,
    rows.map((r) => r.id as string),
  );
}
