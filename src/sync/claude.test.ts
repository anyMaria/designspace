import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbRow, Platform } from '@/platform/types';
import { platformDb } from '@/test/syncDevices';
import { migratedDb } from '@/test/migratedDb';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import { reloadStores } from './refresh';
import { installGate } from './gate';
import { sharedPlaces } from './claudePlaces';
import type { DocNode } from '@/lib/markdown';
import type { ClaudeOp, SentPicture } from './claudeTypes';
import { doForClaude, type Added } from './claude';
import { SyncError } from './api';

const enqueue = vi.hoisted(() => vi.fn());
const enrichNewLink = vi.hoisted(() => vi.fn());
vi.mock('@/workers/ingestQueue', () => ({
  getIngestQueue: () => ({ enqueue }),
  CURRENT_DERIVED_V: 1,
}));
vi.mock('@/features/import/importLink', () => ({ enrichNewLink }));

const id = (n: number): string => `01J${String(n).padStart(23, '0')}`;
const [LIBRARY, BOARD, NOTEBOOK, PAGE, OWN] = [1, 2, 3, 4, 5].map(id);
const NOW = '2026-12-25T00:00:00.000Z';

let platform: Platform;
let files: string[];
const select = (sql: string, params: unknown[] = []): Promise<DbRow[]> =>
  platform.db.select(sql, params);

const picture = (n: number, more: Partial<SentPicture> = {}): SentPicture => ({
  id: id(n),
  file: `file-${n}`,
  name: `Picture ${n}.png`,
  type: 'image/png',
  title: `Picture ${n}`,
  ...more,
});
const online = (file: string) =>
  file === 'file-404'
    ? Promise.reject(new SyncError('not_online'))
    : Promise.resolve(new TextEncoder().encode(file));
const act = (op: ClaudeOp): Promise<Added | null> => doForClaude(platform, op, online);

beforeEach(async () => {
  vi.clearAllMocks();
  files = [];
  const raw = await migratedDb();
  platform = installGate({
    db: platformDb(raw),
    media: {
      importBytes: (name: string, bytes: Uint8Array) => {
        files.push(name);
        const hash = new TextDecoder().decode(bytes);
        return Promise.resolve({ relPath: `media/${name}`, hash, size: 1, mime: 'image/png' });
      },
    },
    net: { enabled: () => true },
  } as unknown as Platform);
  const own = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mine' }] }],
  };
  await platform.db.batch([
    ...[
      [LIBRARY, 'library', 'Library'],
      [BOARD, 'board', 'Branding'],
    ].map((params) => ({
      sql: "INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES (?, ?, ?, '', '')",
      params,
    })),
    {
      sql: "INSERT INTO notebooks (id, name, created_at, updated_at) VALUES (?, 'Research', '', '')",
      params: [NOTEBOOK],
    },
    {
      sql: `INSERT INTO items (id, kind, title, status, body, body_text, notebook_id, page_sort, created_at, updated_at)
            VALUES (?, 'note', 'Posters', 'ok', ?, 'Mine', ?, 1, ?, ?)`,
      params: [PAGE, JSON.stringify(own), NOTEBOOK, NOW, NOW],
    },
    {
      sql: `INSERT INTO items (id, kind, title, status, thumb_v, created_at, updated_at)
            VALUES (?, 'image', 'Own', 'ok', 3, ?, ?)`,
      params: [OWN, NOW, NOW],
    },
    {
      sql: 'INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at) VALUES (?, ?, 0, 0, 100, 100, 4, ?)',
      params: [BOARD, OWN, NOW],
    },
    {
      sql: "INSERT INTO terms (id, facet, name, name_norm, created_at) VALUES ('T', 'vibe', 'Minimal', 'minimal', '')",
    },
  ]);
  await reloadStores(platform);
  useBoardStore.getState().setCurrentBoardId(LIBRARY);
});

const things: ClaudeOp = {
  type: 'things',
  boardId: BOARD,
  things: [
    {
      kind: 'picture',
      id: id(10),
      picture: picture(10, { source: 'https://a.test/about' }),
      note: 'The grid',
      tags: ['Minimal', 'Swiss'],
    },
    { kind: 'link', id: id(11), url: 'https://a.test/page', title: 'An essay', tags: ['swiss'] },
    { kind: 'note', id: id(12), text: 'Look\nfor more', tags: [] },
    { kind: 'picture', id: id(13), picture: picture(13, { file: 'file-404' }), tags: [] },
  ],
};

describe('what Claude adds', () => {
  it('lands on its board only, beside what is there, with tags and where it is from', async () => {
    const added = await act(things);
    expect(added?.message).toBe('Claude added 3 things to Branding');
    const items = await select(
      'SELECT id, kind, title, origin_board_id, source_url, why, url FROM items WHERE id >= ? ORDER BY id',
      [id(10)],
    );
    expect(items).toMatchObject([
      { kind: 'image', title: 'Picture 10', source_url: 'https://a.test/about', why: 'The grid' },
      { kind: 'link', title: 'An essay', url: 'https://a.test/page' },
      { kind: 'note' },
    ]);
    expect(items.every((i) => i.origin_board_id === BOARD)).toBe(true);
    const places = await select('SELECT * FROM placements WHERE item_id >= ?', [id(10)]);
    expect(places.map((p) => p.board_id)).toEqual([BOARD, BOARD, BOARD]);
    expect(places.every((p) => Number(p.x) >= 180 && Number(p.z) > 4)).toBe(true);
    const tags = await select(
      `SELECT it.item_id AS id, t.facet, t.name FROM item_terms it JOIN terms t ON t.id = it.term_id
        ORDER BY it.item_id, t.name`,
    );
    expect(tags.map((t) => [t.id, t.facet, t.name])).toEqual([
      [id(10), 'tag', 'Claude'],
      [id(10), 'vibe', 'Minimal'],
      [id(10), 'tag', 'Swiss'],
      [id(11), 'tag', 'Claude'],
      [id(11), 'tag', 'Swiss'],
      [id(12), 'tag', 'Claude'],
    ]);
    expect(enqueue).toHaveBeenCalledOnce();
    expect(enrichNewLink).toHaveBeenCalledWith(platform, id(11), 'https://a.test/page');
    // The Library map is open: nothing of it shows there.
    expect(useLibraryStore.getState().placements.size).toBe(0);

    expect(await act(things)).toBeNull(); // a second time changes nothing
    expect(await select('SELECT id FROM items')).toHaveLength(5);

    await added?.undo.do();
    const gone = await select('SELECT id FROM items WHERE deleted_at IS NOT NULL');
    expect(gone).toHaveLength(3);
  });

  it('shows a picture the owner has already instead of copying it', async () => {
    await platform.db.execute('UPDATE items SET file_hash = ? WHERE id = ?', [
      // What `sha256Hex` makes of "file-10".
      Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('file-10'))),
      )
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(''),
      OWN,
    ]);
    await act({
      type: 'page',
      id: id(20),
      notebookId: NOTEBOOK,
      title: 'Known',
      text: '![x](item:' + id(10) + ')',
      pictures: [picture(10)],
    });
    expect(files).toEqual([]);
    const [page] = await select('SELECT body FROM items WHERE id = ?', [id(20)]);
    expect(String(page.body)).toContain(`"itemId":"${OWN}"`);
  });

  it('writes a page that says who wrote it, with its pictures in the same notebook', async () => {
    const added = await act({
      type: 'page',
      id: id(20),
      notebookId: NOTEBOOK,
      title: 'Swiss style',
      text: `## Grids\n\n![x](item:${id(21)})\n\n![gone](item:${id(22)})\n\n- [ ] Visit`,
      pictures: [picture(21), picture(22, { file: 'file-404' })],
    });
    expect(added?.message).toBe('Claude wrote “Swiss style” in Research');
    const [page] = await select('SELECT * FROM items WHERE id = ?', [id(20)]);
    expect(page).toMatchObject({ notebook_id: NOTEBOOK, page_sort: 2, title: 'Swiss style' });
    const { content } = JSON.parse(String(page.body)) as { content: { type: string }[] };
    expect(content.map((n) => n.type)).toEqual([
      'paragraph',
      'heading',
      'libraryItem',
      'taskList',
      'paragraph',
    ]);
    expect(String(page.body_text)).toMatch(/^Written by Claude · /);
    const [pic] = await select('SELECT notebook_id, origin_board_id FROM items WHERE id = ?', [
      id(21),
    ]);
    expect(pic).toEqual({ notebook_id: NOTEBOOK, origin_board_id: null });
  });

  it('links to what was in the library already, and to nothing that is gone', async () => {
    const text = `See [The own one](item:${OWN}) and [lost](item:${id(98)})\n\n![x](item:${OWN})`;
    const op: ClaudeOp = {
      type: 'append',
      pageId: PAGE,
      text,
      pictures: [],
      linked: [OWN, id(98)],
    };
    const added = await act(op);
    const [page] = await select('SELECT body, body_text FROM items WHERE id = ?', [PAGE]);
    const { content } = JSON.parse(String(page.body)) as { content: DocNode[] };
    const link = { type: 'itemLink', attrs: { itemId: OWN, label: 'The own one' } };
    expect(content[2].content).toContainEqual(link);
    expect(content[3]).toMatchObject({ type: 'libraryItem', attrs: { itemId: OWN } });
    expect(String(page.body_text)).toContain('See The own one and lost');
    expect(String(page.body)).not.toContain(id(98));
    expect(await act(op)).toBeNull();
    await added?.undo.do();
    expect(await select('SELECT id FROM items WHERE deleted_at IS NOT NULL')).toEqual([]);
  });

  it('adds to a page once, and takes only that away again', async () => {
    const op: ClaudeOp = { type: 'append', pageId: PAGE, text: 'Theirs', pictures: [] };
    const text = async () =>
      String((await select('SELECT body_text FROM items WHERE id = ?', [PAGE]))[0].body_text);
    const added = await act(op);
    expect(await text()).toMatch(/^Mine\s+Added by Claude · [\w ,]+\s+Theirs$/);
    expect(await act(op)).toBeNull();

    // The owner went on writing.
    const [row] = await select('SELECT body FROM items WHERE id = ?', [PAGE]);
    const body = JSON.parse(String(row.body)) as { content: unknown[] };
    body.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'Mine too' }] });
    await platform.db.execute('UPDATE items SET body = ? WHERE id = ?', [
      JSON.stringify(body),
      PAGE,
    ]);
    await added?.undo.do();
    expect((await text()).split(/\s*\n\s*/)).toEqual(['Mine', 'Mine too']);
    await added?.undo.undo();
    expect(await text()).toContain('Theirs');
  });

  it('adds tags that are not there yet, and takes back only those', async () => {
    const op: ClaudeOp = { type: 'tags', itemIds: [OWN, id(99)], tags: ['minimal', '60s'] };
    const added = await act(op);
    expect(added?.message).toBe('Claude added tags to 1 item');
    expect(await act(op)).toBeNull();
    await added?.undo.do();
    expect(await select('SELECT * FROM item_terms')).toEqual([]);
  });
});

describe('what Claude can read', () => {
  it('is what is shared, and only that', async () => {
    await act(things);
    const places = await sharedPlaces(platform.db, [BOARD, NOTEBOOK, LIBRARY, id(77)]);
    expect(places.map((p) => [p.kind, p.name])).toEqual([
      ['board', 'Branding'],
      ['notebook', 'Research'],
    ]);
    expect(places[0].items?.map((i) => i.title)).toEqual(['', 'An essay', 'Picture 10', 'Own']);
    expect(places[0].items?.[0].text).toBe('Look\n\nfor more');
    expect(places[0].items?.[3]).toMatchObject({ kind: 'image', thumb: 3 });
    expect(places[1].pages).toEqual([{ id: PAGE, title: 'Posters', text: 'Mine' }]);
  });

  it('is cut to a size that can be sent', async () => {
    const long = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(50_000) }] }],
    });
    await platform.db.batch(
      Array.from({ length: 60 }, (_, i) => ({
        sql: "INSERT INTO items (id, kind, body, notebook_id, created_at, updated_at) VALUES (?, 'note', ?, ?, '', '')",
        params: [id(100 + i), long, NOTEBOOK],
      })),
    );
    const [place] = await sharedPlaces(platform.db, [NOTEBOOK]);
    expect(place.pages).toHaveLength(61);
    expect(JSON.stringify(place).length).toBeLessThan(1_400_000);
  });
});
