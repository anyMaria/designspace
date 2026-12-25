import type { DbRow, DbStatement, Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { PLACEHOLDER_SIZE } from '@/features/import/fitPlacements';
import { newId } from '@/lib/ids';
import { refreshStores } from '@/sync/refresh';
import { createCompositeCommand } from './composite';
import { createAddItemsCommand, createTrashCommand } from './itemCommands';
import type { Command } from './types';

const GAP = 20;

/** The card's caption for one of several files. */
function titleOf(link: Item, i: number, count: number): string {
  return count > 1 ? `${link.title} (${i + 1}/${count})` : link.title;
}

function captionBody(text: string): string {
  const content = text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }));
  return JSON.stringify({ type: 'doc', content });
}

/** Everything the owner gave the link goes to the files that take its place: title, note, tags,
 * favourite, connections, and its place on every other board. */
async function takeOver(
  platform: Platform,
  link: Item,
  ids: string[],
  boardId: string,
): Promise<void> {
  const caption = link.descriptionText?.trim() || link.linkMeta?.description?.trim() || '';
  const captionJson = link.description
    ? JSON.stringify(link.description)
    : caption
      ? captionBody(caption)
      : null;
  const statements: DbStatement[] = ids.flatMap((id, i) => [
    {
      // An address says little: without a page title the file keeps its own name.
      sql: `UPDATE items SET title = CASE WHEN ?2 = '' THEN title ELSE ?2 END, source_url = ?3,
              why = ?4, artist = ?5, favorite = ?6, sorted_at = ?7, updated_at = ?8, part_id = ?9
            WHERE id = ?1`,
      params: [
        id,
        link.linkMeta?.title ? titleOf(link, i, ids.length) : '',
        link.url ?? null,
        link.why,
        link.artist,
        link.favorite ? 1 : 0,
        link.sortedAt,
        new Date().toISOString(),
        link.partId ?? null,
      ],
    },
    {
      sql: `INSERT OR IGNORE INTO item_terms (item_id, term_id, via, added_at)
            SELECT ?, term_id, via, added_at FROM item_terms WHERE item_id = ?`,
      params: [id, link.id],
    },
    {
      sql: `INSERT OR IGNORE INTO placements (board_id, item_id, x, y, w, h, z, added_at)
            SELECT board_id, ?1, x + ?2, y, ?3, ?3, z, added_at
            FROM placements WHERE item_id = ?4 AND board_id <> ?5`,
      params: [id, i * (PLACEHOLDER_SIZE + GAP), PLACEHOLDER_SIZE, link.id, boardId],
    },
  ]);
  const [first] = ids;
  if (captionJson)
    statements.push({
      sql: 'UPDATE items SET description = ?, description_text = ? WHERE id = ?',
      params: [captionJson, caption, first],
    });
  const lines = await platform.db.select<DbRow>(
    'SELECT * FROM manual_connections WHERE from_id = ?1 OR to_id = ?1',
    [link.id],
  );
  for (const line of lines)
    statements.push({
      sql: `INSERT OR IGNORE INTO manual_connections (id, from_id, to_id, label, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      params: [
        newId(),
        line.from_id === link.id ? first : line.from_id,
        line.to_id === link.id ? first : line.to_id,
        line.label,
        line.created_at,
      ],
    });
  await platform.db.batch(statements);
  await refreshStores(
    platform,
    new Map([
      ['items', new Set(ids)],
      ['item_terms', new Set(ids)],
      ['manual_connections', new Set(ids)],
    ]),
  );
}

/** A link makes way for the video or pictures behind it. The files are in the library already,
 * placed on `boardId`; undo brings the link back and puts them in the Trash. */
export function createReplaceLinkCommand(
  platform: Platform,
  link: Item,
  ids: string[],
  boardId: string,
): Command {
  return createCompositeCommand(ids.length > 1 ? 'Get the files' : 'Get the file', [
    createAddItemsCommand(platform, ids),
    { label: '', do: () => takeOver(platform, link, ids, boardId), undo: () => undefined },
    createTrashCommand(platform, [link.id]),
  ]);
}
