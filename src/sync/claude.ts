import type { DbRow, DbStatement, ImportResult, Platform } from '@/platform/types';
import { createCompositeCommand } from '@/commands/composite';
import { createTrashCommand } from '@/commands/itemCommands';
import type { Command } from '@/commands/types';
import { noteGeometry } from '@/design/tokens';
import { enrichNewLink } from '@/features/import/importLink';
import { fetchPlacementSnapshot, findByHash, placeBatch } from '@/features/import/importItems';
import { PLACEHOLDER_SIZE } from '@/features/import/fitPlacements';
import { savePageDraft } from '@/features/notebook/openDrafts';
import { en } from '@/i18n/en';
import { unionRects } from '@/lib/geometry';
import { newId } from '@/lib/ids';
import { markdownToBlocks, type DocNode } from '@/lib/markdown';
import { normalize } from '@/lib/normalize';
import { noteBodyToPlainText } from '@/lib/noteText';
import { sha256Hex } from '@/lib/sha256';
import { useLibraryStore } from '@/state/libraryStore';
import { getIngestQueue } from '@/workers/ingestQueue';
import type { ClaudeOp, NewThing, SentPicture } from './claudeTypes';
import { SyncError } from './api';
import { refreshStores, type Changed } from './refresh';

/** Doing in the library what Claude did in a conversation (docs/CLAUDE_PLAN.md). It can only add.
 * Everything of one step is written at once, and doing a step twice changes nothing. */

const GAP = 80;
const T = en.claude;

/** What a step did, for the message with "Show" and "Undo". */
export interface Added {
  message: string;
  place: { kind: 'board'; id: string } | { kind: 'page'; notebookId: string; id: string } | null;
  undo: Command;
}

export type FetchPicture = (file: string) => Promise<Uint8Array<ArrayBuffer>>;

function changedOf(rows: Record<string, string[]>): Changed {
  return new Map(Object.entries(rows).map(([table, keys]) => [table, new Set(keys)]));
}

/** Rows that are written one way and back. */
function rowsCommand(
  platform: Platform,
  forward: DbStatement[],
  backward: DbStatement[],
  changed: Changed,
): Command {
  const run = async (statements: DbStatement[]): Promise<void> => {
    await platform.db.batch(statements);
    await refreshStores(platform, changed);
  };
  return { label: T.undoLabel, do: () => run(forward), undo: () => run(backward) };
}

// ---------------------------------------------------------------------------------- Tags

interface Tagging {
  statements: DbStatement[];
  /** `item|term` of what was not there before. */
  links: string[];
  terms: string[];
}

/** Tags by name: one that exists, whatever kind it is, or a new one. */
async function tagging(
  platform: Platform,
  wanted: { itemId: string; names: string[] }[],
  now: string,
): Promise<Tagging> {
  const terms = await platform.db.select<DbRow>('SELECT id, facet, name_norm FROM terms');
  // An item has one Type, which only the owner chooses.
  const known = new Map<string, string>();
  for (const facet of ['movement', 'vibe', 'tag'])
    for (const t of terms) if (t.facet === facet) known.set(String(t.name_norm), String(t.id));
  let sort = terms.filter((t) => t.facet === 'tag').length;
  const has = new Set(
    (
      await platform.db.select<DbRow>(
        `SELECT it.item_id, it.term_id, t.name_norm FROM item_terms it JOIN terms t ON t.id = it.term_id
          WHERE it.item_id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(wanted.map((w) => w.itemId))],
      )
    ).map((r) => `${String(r.item_id)}|${String(r.name_norm)}`),
  );
  const out: Tagging = { statements: [], links: [], terms: [] };
  for (const { itemId, names } of wanted)
    for (const name of names) {
      const norm = normalize(name);
      if (!norm || has.has(`${itemId}|${norm}`)) continue;
      has.add(`${itemId}|${norm}`);
      let termId = known.get(norm);
      if (!termId) {
        termId = newId();
        known.set(norm, termId);
        out.terms.push(termId);
        out.statements.push({
          sql: `INSERT INTO terms (id, facet, name, name_norm, ai_hint, sort, created_at)
                VALUES (?, 'tag', ?, ?, NULL, ?, ?)`,
          params: [termId, name, norm, sort++, now],
        });
      }
      out.links.push(`${itemId}|${termId}`);
      out.statements.push({
        sql: `INSERT OR IGNORE INTO item_terms (item_id, term_id, via, added_at)
              VALUES (?, ?, 'ai', ?)`,
        params: [itemId, termId, now],
      });
    }
  return out;
}

// ------------------------------------------------------------------------------ Pictures

interface Stored {
  picture: SentPicture;
  /** The id in the library: another one when the owner has this picture already. */
  id: string;
  /** Null when it was there already. */
  file: ImportResult | null;
}

/** Brings the pictures into the library folder. Null for one that is no longer online. */
async function store(
  platform: Platform,
  picture: SentPicture,
  fetchPicture: FetchPicture,
): Promise<Stored | null> {
  const [there] = await platform.db.select('SELECT id FROM items WHERE id = ?', [picture.id]);
  if (there) return { picture, id: picture.id, file: null };
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await fetchPicture(picture.file);
  } catch (err) {
    if (err instanceof SyncError && err.code === 'not_online') return null;
    throw err;
  }
  const known = await findByHash(platform, await sha256Hex(bytes));
  if (known && !known.deletedAt) return { picture, id: known.id, file: null };
  return { picture, id: picture.id, file: await platform.media.importBytes(picture.name, bytes) };
}

function pictureRow(
  { picture, id, file }: Stored,
  now: string,
  home: { boardId: string | null; notebookId: string | null; why?: string },
): DbStatement[] {
  if (!file) return [];
  return [
    {
      sql: `INSERT OR IGNORE INTO items
              (id, kind, title, file_path, file_name, file_hash, file_size, mime, status, derived_v,
               created_at, updated_at, origin_board_id, notebook_id, source_url, why)
            VALUES (?, 'image', ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        picture.title || picture.name.replace(/\.[^.]+$/, ''),
        file.relPath,
        picture.name,
        file.hash,
        file.size,
        file.mime,
        now,
        now,
        home.boardId,
        home.notebookId,
        picture.source ?? null,
        home.why ?? null,
      ],
    },
  ];
}

function prepare(platform: Platform, stored: Stored[]): void {
  getIngestQueue(platform).enqueue(
    stored.flatMap(({ id, file }) =>
      file ? [{ itemId: id, relPath: file.relPath, mime: file.mime }] : [],
    ),
  );
}

// --------------------------------------------------------------------------------- Pages

const day = (now: string): string =>
  new Date(now).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' });
const signed = (text: string): DocNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text, marks: [{ type: 'italic' }] }],
});

/** The text with its pictures under the ids they have here, and with links to what was in the library
 * already. What is gone is left out; where it was named in a sentence, its name stays. */
async function written(
  platform: Platform,
  { text, linked = [] }: { text: string; linked?: string[] },
  stored: Stored[],
): Promise<DocNode[]> {
  const there = await platform.db.select<DbRow>(
    'SELECT id FROM items WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(linked)],
  );
  const ids = new Map([
    ...there.map((r): [string, string] => [String(r.id), String(r.id)]),
    ...stored.map((s): [string, string] => [s.picture.id, s.id]),
  ]);
  const walk = (nodes: DocNode[]): DocNode[] =>
    nodes.flatMap((node) => {
      if (node.type === 'libraryItem') {
        const itemId = ids.get(String(node.attrs?.itemId));
        return itemId ? [{ ...node, attrs: { ...node.attrs, itemId } }] : [];
      }
      if (node.type === 'itemLink' && !ids.has(String(node.attrs?.itemId))) {
        const label = typeof node.attrs?.label === 'string' ? node.attrs.label : '';
        return label
          ? [{ type: 'text', text: label, ...(node.marks ? { marks: node.marks } : {}) }]
          : [];
      }
      return [node.content ? { ...node, content: walk(node.content) } : node];
    });
  return walk(markdownToBlocks(text));
}

async function storeAll(
  platform: Platform,
  pictures: SentPicture[],
  fetchPicture: FetchPicture,
): Promise<Stored[]> {
  const stored: Stored[] = [];
  for (const picture of pictures) {
    const one = await store(platform, picture, fetchPicture);
    if (one) stored.push(one);
  }
  return stored;
}

const freshIds = (stored: Stored[]): string[] => stored.filter((s) => s.file).map((s) => s.id);
const tagNew = (ids: string[]) => ids.map((itemId) => ({ itemId, names: [T.tag] }));
const itemTermsOf = (tags: Tagging) => ({ terms: tags.terms, item_terms: tags.links });

async function newPage(
  platform: Platform,
  op: Extract<ClaudeOp, { type: 'page' }>,
  fetchPicture: FetchPicture,
): Promise<Added | null> {
  const { db } = platform;
  const [there] = await db.select('SELECT id FROM items WHERE id = ?', [op.id]);
  if (there) return null;
  const [notebook] = await db.select<DbRow>(
    `SELECT n.name, (SELECT MAX(page_sort) FROM items WHERE notebook_id = n.id) AS last
       FROM notebooks n WHERE n.id = ?`,
    [op.notebookId],
  );
  if (!notebook) return null;
  const now = new Date().toISOString();
  const stored = await storeAll(platform, op.pictures, fetchPicture);
  const body = {
    type: 'doc',
    content: [
      signed(T.writtenBy(day(now))),
      ...(await written(platform, op, stored)),
      { type: 'paragraph' }, // to go on writing under it
    ],
  };
  const fresh = freshIds(stored);
  const tags = await tagging(platform, tagNew([op.id, ...fresh]), now);
  await db.batch([
    ...stored.flatMap((s) => pictureRow(s, now, { boardId: null, notebookId: op.notebookId })),
    {
      sql: `INSERT INTO items (id, kind, title, status, derived_v, sorted_at, created_at, updated_at,
              body, body_text, color, notebook_id, page_sort)
            VALUES (?, 'note', ?, 'ok', 0, ?, ?, ?, ?, ?, 'cream', ?, ?)`,
      params: [
        op.id,
        op.title,
        now,
        now,
        now,
        JSON.stringify(body),
        noteBodyToPlainText(body),
        op.notebookId,
        Number(notebook.last ?? 0) + 1,
      ],
    },
    ...tags.statements,
  ]);
  await refreshStores(platform, changedOf({ items: [op.id, ...fresh], ...itemTermsOf(tags) }));
  prepare(platform, stored);
  return {
    message: T.wrotePage(op.title, String(notebook.name)),
    place: { kind: 'page', notebookId: op.notebookId, id: op.id },
    undo: createTrashCommand(platform, [op.id, ...fresh]),
  };
}

function bodyStatement(id: string, body: string, now: string): DbStatement {
  return {
    sql: 'UPDATE items SET body = ?, body_text = ?, updated_at = ? WHERE id = ?',
    params: [body, noteBodyToPlainText(JSON.parse(body)), now, id],
  };
}

/** Takes what was added off the page again, and nothing the owner wrote since. */
function createTakeOffCommand(platform: Platform, pageId: string, added: DocNode[]): Command {
  const gone = new Set(added.map((node) => JSON.stringify(node)));
  let was = '';
  const set = async (body: string): Promise<void> => {
    await platform.db.batch([bodyStatement(pageId, body, new Date().toISOString())]);
    await refreshStores(platform, changedOf({ items: [pageId] }));
  };
  return {
    label: T.undoLabel,
    do: async () => {
      await savePageDraft(pageId);
      const [row] = await platform.db.select<DbRow>('SELECT body FROM items WHERE id = ?', [
        pageId,
      ]);
      was = String(row?.body ?? '');
      if (!was) return;
      const doc = JSON.parse(was) as DocNode;
      const content = doc.content?.filter((node) => !gone.has(JSON.stringify(node))) ?? [];
      await set(
        JSON.stringify({ ...doc, content: content.length > 0 ? content : [{ type: 'paragraph' }] }),
      );
    },
    undo: async () => {
      if (was) await set(was);
    },
  };
}

async function addToPage(
  platform: Platform,
  op: Extract<ClaudeOp, { type: 'append' }>,
  fetchPicture: FetchPicture,
): Promise<Added | null> {
  const { db } = platform;
  const read = async (): Promise<DbRow | undefined> => {
    await savePageDraft(op.pageId); // what the owner is writing on it right now
    return (await db.select<DbRow>('SELECT * FROM items WHERE id = ?', [op.pageId]))[0];
  };
  const first = await read();
  if (!first?.notebook_id) return null;
  const notebookId = String(first.notebook_id);
  const now = new Date().toISOString();
  const stored = await storeAll(platform, op.pictures, fetchPicture);
  const more = await written(platform, op, stored);
  // Written by a device that lost its connection before it could say so.
  const plain = noteBodyToPlainText({ type: 'doc', content: more });
  const fresh = freshIds(stored);
  const tags = await tagging(platform, tagNew(fresh), now);

  const page = (await read()) ?? first; // fetching pictures may have taken a while
  if (plain && String(page.body_text ?? '').includes(plain)) return null;
  const before = typeof page.body === 'string' ? page.body : '{"type":"doc","content":[]}';
  const content = [...((JSON.parse(before) as { content?: DocNode[] }).content ?? [])];
  while (content.at(-1)?.type === 'paragraph' && !content.at(-1)?.content?.length) content.pop();
  const after = JSON.stringify({
    type: 'doc',
    content: [...content, signed(T.addedBy(day(now))), ...more, { type: 'paragraph' }],
  });
  await db.batch([
    ...stored.flatMap((s) => pictureRow(s, now, { boardId: null, notebookId })),
    bodyStatement(op.pageId, after, now),
    ...tags.statements,
  ]);
  await refreshStores(platform, changedOf({ items: [op.pageId, ...fresh], ...itemTermsOf(tags) }));
  prepare(platform, stored);

  const text = createTakeOffCommand(platform, op.pageId, [signed(T.addedBy(day(now))), ...more]);
  return {
    message: T.addedToPage(String(page.title) || en.notebook.untitled),
    place: { kind: 'page', notebookId, id: op.pageId },
    undo:
      fresh.length > 0
        ? createCompositeCommand(text.label, [text, createTrashCommand(platform, fresh)])
        : text,
  };
}

// --------------------------------------------------------------------------------- Boards

function noteBody(text: string): object {
  return {
    type: 'doc',
    content: text
      .split(/\n+/)
      .filter((line) => line.trim())
      .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
  };
}

/** A note is as high as its text, up to the size of a picture. */
function noteSize(text: string): { w: number; h: number } {
  const { defaultW, defaultH, pad, lineHeight } = noteGeometry;
  const perLine = 28;
  const lines = text.split(/\n+/).reduce((n, l) => n + Math.ceil((l.length + 1) / perLine), 0);
  const h = Math.min(PLACEHOLDER_SIZE, Math.max(defaultH, lines * lineHeight + 2 * pad));
  return { w: h > defaultH ? PLACEHOLDER_SIZE : defaultW, h };
}

const hostOf = (url: string): string => new URL(url).hostname;

async function addToBoard(
  platform: Platform,
  op: Extract<ClaudeOp, { type: 'things' }>,
  fetchPicture: FetchPicture,
): Promise<Added | null> {
  const { db } = platform;
  const [found] = await db.select<DbRow>(
    `SELECT id, kind, name FROM boards WHERE (id = ? AND deleted_at IS NULL) OR kind = 'library'
      ORDER BY kind = 'library' LIMIT 1`,
    [op.boardId],
  );
  if (!found) return null;
  // The board was removed meanwhile: the Library map keeps it.
  const boardId = String(found.id);
  const home = found.kind === 'library' ? null : boardId;
  const now = new Date().toISOString();

  const here = new Set(
    (await db.select<DbRow>('SELECT item_id FROM placements WHERE board_id = ?', [boardId])).map(
      (r) => String(r.item_id),
    ),
  );
  const rows: { id: string; thing: NewThing; statements: DbStatement[]; isNew: boolean }[] = [];
  const stored: Stored[] = [];
  const links: { id: string; url: string }[] = [];
  const known = await db.select<DbRow>(
    'SELECT id FROM items WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(op.things.map((t) => t.id))],
  );
  const done = new Set(known.map((r) => String(r.id)));
  for (const thing of op.things) {
    if (done.has(thing.id)) continue;
    if (thing.kind === 'picture') {
      const one = await store(platform, thing.picture, fetchPicture);
      if (!one) continue;
      stored.push(one);
      const statements = pictureRow(one, now, {
        boardId: home,
        notebookId: null,
        why: thing.note,
      });
      if (!here.has(one.id) && !rows.some((r) => r.id === one.id))
        rows.push({ id: one.id, thing, statements, isNew: !!one.file });
    } else if (thing.kind === 'link') {
      links.push({ id: thing.id, url: thing.url });
      const statement = {
        sql: `INSERT INTO items (id, kind, title, url, why, status, derived_v, created_at, updated_at,
                origin_board_id)
              VALUES (?, 'link', ?, ?, ?, 'pending', 0, ?, ?, ?)`,
        params: [
          thing.id,
          thing.title || hostOf(thing.url),
          thing.url,
          thing.note ?? null,
          now,
          now,
          home,
        ],
      };
      rows.push({ id: thing.id, thing, statements: [statement], isNew: true });
    } else {
      const body = noteBody(thing.text);
      const statement = {
        sql: `INSERT INTO items (id, kind, title, status, derived_v, sorted_at, created_at,
                updated_at, body, body_text, color, origin_board_id)
              VALUES (?, 'note', '', 'ok', 0, ?, ?, ?, ?, ?, 'cream', ?)`,
        params: [thing.id, now, now, now, JSON.stringify(body), noteBodyToPlainText(body), home],
      };
      rows.push({ id: thing.id, thing, statements: [statement], isNew: true });
    }
  }
  if (rows.length === 0) return null;

  // Together, to the right of what is there.
  const occupied = await fetchPlacementSnapshot(platform, boardId);
  const all = unionRects(occupied);
  const at = all ? { x: all.x + all.w + GAP, y: all.y } : { x: 0, y: 0 };
  const rects = placeBatch(at, rows.length, occupied, {
    aspects: rows.map(() => 1),
    anchor: 'topLeft',
  });
  const z = Math.max(-1, ...occupied.map((p) => p.z)) + 1;
  const places = rows.map(({ id, thing }, i): DbStatement => {
    const size =
      thing.kind === 'note' ? noteSize(thing.text) : { w: PLACEHOLDER_SIZE, h: PLACEHOLDER_SIZE };
    return {
      sql: `INSERT OR IGNORE INTO placements (board_id, item_id, x, y, w, h, z, added_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [boardId, id, rects[i].x, rects[i].y, size.w, size.h, z + i, now],
    };
  });
  const tags = await tagging(
    platform,
    rows.map(({ id, thing }) => ({ itemId: id, names: [...thing.tags, T.tag] })),
    now,
  );
  await db.batch([...rows.flatMap((r) => r.statements), ...places, ...tags.statements]);
  await refreshStores(
    platform,
    changedOf({
      items: rows.map((r) => r.id),
      placements: rows.map((r) => `${boardId}|${r.id}`),
      ...itemTermsOf(tags),
    }),
  );
  prepare(platform, stored);
  // Only the PC may go and look at a page; from a phone it travels as "pending".
  if (platform.net.enabled())
    for (const { id, url } of links) void enrichNewLink(platform, id, url);

  const fresh = rows.filter((r) => r.isNew).map((r) => r.id);
  const old = rows.flatMap((r, i) => (r.isNew ? [] : [{ id: r.id, place: places[i] }]));
  const undo = [createTrashCommand(platform, fresh)];
  if (old.length > 0)
    undo.push(
      rowsCommand(
        platform,
        old.map(({ id }) => ({
          sql: 'DELETE FROM placements WHERE board_id = ? AND item_id = ?',
          params: [boardId, id],
        })),
        old.map((o) => o.place),
        changedOf({ placements: old.map(({ id }) => `${boardId}|${id}`) }),
      ),
    );
  return {
    message: T.addedToBoard(rows.length, home ? String(found.name) : en.mobile.library),
    place: { kind: 'board', id: boardId },
    undo: createCompositeCommand(T.undoLabel, undo),
  };
}

async function addTags(
  platform: Platform,
  op: Extract<ClaudeOp, { type: 'tags' }>,
): Promise<Added | null> {
  const now = new Date().toISOString();
  const ids = op.itemIds.filter((id) => useLibraryStore.getState().items.has(id));
  const tags = await tagging(
    platform,
    ids.map((itemId) => ({ itemId, names: op.tags })),
    now,
  );
  if (tags.links.length === 0) return null;
  const changed = changedOf(itemTermsOf(tags));
  await platform.db.batch(tags.statements);
  await refreshStores(platform, changed);
  const links = tags.links.map((key) => key.split('|'));
  return {
    message: T.tagged(new Set(links.map(([id]) => id)).size),
    place: null,
    undo: rowsCommand(
      platform,
      links.map((params) => ({
        sql: 'DELETE FROM item_terms WHERE item_id = ? AND term_id = ?',
        params,
      })),
      links.map((params) => ({
        sql: "INSERT OR IGNORE INTO item_terms (item_id, term_id, via, added_at) VALUES (?, ?, 'ai', ?)",
        params: [...params, now],
      })),
      changed,
    ),
  };
}

/** Does one step. Null when there was nothing (left) to do. */
export function doForClaude(
  platform: Platform,
  op: ClaudeOp,
  fetchPicture: FetchPicture,
): Promise<Added | null> {
  switch (op.type) {
    case 'page':
      return newPage(platform, op, fetchPicture);
    case 'append':
      return addToPage(platform, op, fetchPicture);
    case 'things':
      return addToBoard(platform, op, fetchPicture);
    case 'tags':
      return addTags(platform, op);
  }
}
