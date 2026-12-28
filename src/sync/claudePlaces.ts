import type { DbRow, Platform } from '@/platform/types';
import { docToMarkdown } from '@/lib/markdown';
import type { SharedItem, SharedPage, SharedPlace } from './claudeTypes';

/** What Claude gets to read: the notebooks and mood boards with "Share with Claude" on, and nothing
 * else (docs/CLAUDE_PLAN.md). Only columns that every device has the same, in a fixed order, so all
 * devices make the same copy of a place. */

type Db = Platform['db'];

const MAX_ITEMS = 1500;
const MAX_NOTE = 2000;
const MAX_PAGE = 40_000;
/** The Worker takes 1.5 MB. */
const MAX_PLACE = 1_400_000;

const cut = (value: unknown, max: number): string | undefined => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

function hexes(value: unknown): string[] | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const list = (JSON.parse(value) as { hex?: unknown }[]).map((c) => String(c.hex));
    return list.length > 0 ? list.slice(0, 6) : undefined;
  } catch {
    return undefined;
  }
}

async function boardItems(db: Db, boardId: string): Promise<SharedItem[]> {
  const ids = `SELECT p.item_id FROM placements p JOIN items i ON i.id = p.item_id
     WHERE p.board_id = ?1 AND i.deleted_at IS NULL ORDER BY i.id DESC LIMIT ${MAX_ITEMS}`;
  const rows = await db.select<DbRow>(
    `SELECT id, kind, title, url, source_url, body_text, description_text, why, artist, palette,
            swatch_colors, color, status, thumb_v
       FROM items WHERE id IN (${ids}) ORDER BY id DESC`,
    [boardId],
  );
  const tags = new Map<string, string[]>();
  for (const row of await db.select<DbRow>(
    `SELECT it.item_id, t.name FROM item_terms it JOIN terms t ON t.id = it.term_id
      WHERE it.item_id IN (${ids}) ORDER BY t.name, t.id`,
    [boardId],
  )) {
    const id = String(row.item_id);
    tags.set(id, [...(tags.get(id) ?? []), String(row.name)]);
  }
  return rows.map((row) => {
    const id = String(row.id);
    const kind = String(row.kind);
    const item: SharedItem = {
      id,
      kind,
      title: cut(row.title, 300) ?? '',
      tags: tags.get(id),
      url: cut(row.url ?? row.source_url, 1000),
      text: kind === 'note' ? cut(row.body_text, MAX_NOTE) : undefined,
      description: cut(row.description_text, MAX_NOTE),
      why: cut(row.why, MAX_NOTE),
      by: cut(row.artist, 200),
      colors: hexes(row.swatch_colors) ?? hexes(row.palette),
      thumb: row.status === 'ok' && Number(row.thumb_v) > 0 ? Number(row.thumb_v) : undefined,
    };
    return item;
  });
}

async function notebookPages(db: Db, notebookId: string): Promise<SharedPage[]> {
  const rows = await db.select<DbRow>(
    `SELECT id, title, body FROM items
      WHERE notebook_id = ? AND kind = 'note' AND deleted_at IS NULL ORDER BY page_sort, id`,
    [notebookId],
  );
  const bodies = rows.map((row): unknown => {
    try {
      return typeof row.body === 'string' ? JSON.parse(row.body) : null;
    } catch {
      return null;
    }
  });
  // Only the names of what is on these pages.
  const named = new Set(
    rows.flatMap((r) => [...String(r.body).matchAll(/"itemId":"(\w+)"/g)].map((m) => m[1])),
  );
  const names = new Map(
    (
      await db.select<DbRow>(
        'SELECT id, title FROM items WHERE id IN (SELECT value FROM json_each(?))',
        [JSON.stringify([...named])],
      )
    ).map((r) => [String(r.id), String(r.title)]),
  );
  return rows.map((row, i) => ({
    id: String(row.id),
    title: String(row.title),
    text:
      cut(
        docToMarkdown(bodies[i], (id) => names.get(id) ?? ''),
        MAX_PAGE,
      ) ?? '',
  }));
}

/** Keeps a very large place within what the Worker takes: the end of the list, or of long pages,
 * is left out. */
function fit(place: SharedPlace): SharedPlace {
  let at = place;
  for (let max = MAX_PAGE / 2; JSON.stringify(at).length > MAX_PLACE && max > 100; max /= 2)
    at = {
      ...at,
      items: at.items?.slice(0, Math.ceil(at.items.length / 2)),
      pages: at.pages?.map((p) => ({ ...p, text: cut(p.text, max) ?? '' })),
    };
  return at;
}

export async function sharedPlaces(db: Db, ids: string[]): Promise<SharedPlace[]> {
  const list = JSON.stringify(ids);
  const rows = await db.select<DbRow>(
    `SELECT id, name, 'board' AS kind FROM boards
      WHERE kind = 'board' AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?1))
     UNION ALL
     SELECT id, name, 'notebook' FROM notebooks
      WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?1))`,
    [list],
  );
  const places: SharedPlace[] = [];
  for (const row of rows) {
    const id = String(row.id);
    const name = String(row.name);
    places.push(
      fit(
        row.kind === 'board'
          ? { id, kind: 'board', name, items: await boardItems(db, id) }
          : { id, kind: 'notebook', name, pages: await notebookPages(db, id) },
      ),
    );
  }
  return places;
}
