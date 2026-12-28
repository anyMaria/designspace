import type { DbRow, DbStatement, Platform } from '@/platform/types';
import { CURRENT_DERIVED_V, FONT_DERIVED_V } from '@/workers/ingestQueue';
import type { Op } from './ops';
import { remoteCoverPath, remoteFilePath } from './paths';

type Db = Platform['db'];
type Role = 'pc' | 'web';

/** The device's own notes about items: where their files are and which previews it has. None of it
 * is synced. */

/** Nothing on a phone is made again because the app got better at it: the PC does that. */
const NEVER_DERIVE_AGAIN = 1000;

/** Files that are in this device's library and not on its list yet are its own. On the PC they are
 * safe; a phone still has to send them. Runs before a merge, so everything on the list afterwards
 * came from another device. */
export async function noteOwnFiles(db: Db, role: Role): Promise<void> {
  await db.execute(
    `INSERT OR IGNORE INTO cloud_files (hash, original, light)
     SELECT hash, ?1, 'todo' FROM (
       SELECT file_hash AS hash, file_path AS path FROM items
       UNION ALL SELECT file_hash, file_path FROM font_files WHERE deleted_at IS NULL)
     WHERE hash IS NOT NULL AND path IS NOT NULL AND (?2 = 'web' OR path NOT LIKE 'cloud/%')
       AND hash NOT IN (SELECT hash FROM cloud_files)`,
    [role === 'web' ? 'queued' : 'safe', role],
  );
}

/** What a phone needs to show an item whose file is elsewhere: a path the web app can serve. An
 * item that is still being prepared on another device waits, so nobody prepares it twice. */
async function pathStatements(db: Db, ids: string[] | null): Promise<DbStatement[]> {
  const rows = await db.select<DbRow>(
    `SELECT id, kind, file_hash, file_name, thumb_v FROM items
     WHERE file_path IS NULL ${ids ? 'AND id IN (SELECT value FROM json_each(?))' : ''}
       AND ((file_hash IS NOT NULL AND (status <> 'pending' OR file_hash IN
               (SELECT hash FROM cloud_files WHERE original <> 'safe')))
         OR (kind = 'link' AND cover_path IS NULL AND thumb_v > 0))`,
    ids ? [JSON.stringify(ids)] : [],
  );
  return rows.map((r) =>
    r.kind === 'link'
      ? {
          sql: 'UPDATE items SET cover_path = ? WHERE id = ?',
          params: [remoteCoverPath(String(r.id)), r.id],
        }
      : {
          sql: 'UPDATE items SET file_path = ? WHERE id = ?',
          params: [remoteFilePath(String(r.file_hash), String(r.file_name ?? '')), r.id],
        },
  );
}

/** After merging `ops` from other devices. */
export async function noteRemote(db: Db, role: Role, ops: Op[]): Promise<void> {
  const items = ops.filter((op) => op.t === 'items' && !op.x && op.f);
  const made = items.filter((op) => op.f?.derived).map((op) => op.k);
  const thumbs = items
    .filter((op) => typeof op.f?.thumb_v?.[1] === 'number')
    .map((op) => [op.k, op.f?.thumb_v[1]]);
  const hashes = [
    ...items.map((op) => op.f?.file?.[2]),
    ...ops.filter((op) => op.t === 'font_files' && !op.x).map((op) => op.f?.file?.[2]),
  ].filter((h) => typeof h === 'string');

  const statements: DbStatement[] = [];
  if (hashes.length > 0 && role === 'web')
    statements.push({
      sql: `INSERT OR IGNORE INTO cloud_files (hash, original, light)
            SELECT DISTINCT value, 'safe', 'online' FROM json_each(?)`,
      params: [JSON.stringify(hashes)],
    });
  if (thumbs.length > 0)
    statements.push({
      // Only where the other device's preview is the one that counts.
      sql: `INSERT INTO cloud_thumbs (item_id, thumb_v)
            SELECT i.id, i.thumb_v FROM json_each(?) j
              JOIN items i ON i.id = json_extract(j.value, '$[0]')
             WHERE i.thumb_v = json_extract(j.value, '$[1]') AND i.thumb_v > 0
            ON CONFLICT (item_id) DO UPDATE SET thumb_v = excluded.thumb_v, tries = 0, retry_at = 0
             WHERE excluded.thumb_v > thumb_v`,
      params: [JSON.stringify(thumbs)],
    });
  if (made.length > 0)
    statements.push({
      sql: `UPDATE items SET derived_v = CASE WHEN ?2 = 'web' THEN ${NEVER_DERIVE_AGAIN}
              WHEN kind = 'font' THEN ${FONT_DERIVED_V} ELSE ${CURRENT_DERIVED_V} END
            WHERE id IN (SELECT value FROM json_each(?1)) AND derived_v = 0 AND status <> 'pending'`,
      params: [JSON.stringify(made), role],
    });
  if (statements.length > 0) await db.batch(statements);

  if (role === 'web' && items.length > 0)
    await notePaths(
      db,
      items.map((op) => op.k),
    );
}

export async function notePaths(db: Db, ids: string[] | null): Promise<void> {
  const statements = await pathStatements(db, ids);
  if (statements.length > 0) await db.batch(statements);
}
