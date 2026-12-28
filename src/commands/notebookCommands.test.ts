import { beforeEach, describe, expect, it } from 'vitest';
import { itemToCard } from '@/canvas/itemCards';
import { isInLibrary } from '@/lib/boardScope';
import { noteBodyToPlainText } from '@/lib/noteText';
import { itemsOnPage, pageConnections, pagesByNotebook, withPageItems } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import { loadPlayground, usePlaygroundStore } from '@/state/playgroundStore';
import type { Item, Placement } from '@/state/types';
import type { Platform } from '@/platform/types';
import { dbPlatform, type DbPlatform } from '@/test/dbPlatform';
import { useHistoryStore } from './history';
import {
  createCreateNotebookCommand,
  createCreatePageCommand,
  createMovePageCommand,
  createMovePageToCommand,
  createNotesToNotebookCommand,
  createPutInNewNotebookCommand,
  createPutInNotebookCommand,
  createSavePageCommand,
  createTakeOffPageCommand,
  createTrashPageCommand,
} from './notebookCommands';
import type { Command } from './types';

let db: DbPlatform;
const run = (command: Command | null) => useHistoryStore.getState().execute(command!);
const undo = () => useHistoryStore.getState().undo();
const item = (id: string): Item => useLibraryStore.getState().items.get(id)!;
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
const page = (...content: unknown[]) => ({ type: 'doc', content });
const show = (itemId: string) => ({ type: 'libraryItem', attrs: { itemId, size: 'medium' } });
const name = (itemId: string, label: string) => ({
  type: 'paragraph',
  content: [{ type: 'itemLink', attrs: { itemId, label } }],
});

async function newNotebook(title: string): Promise<string> {
  const { command, notebook } = createCreateNotebookCommand(db.platform, title, 'mint');
  await run(command);
  return notebook.id;
}
async function newPage(notebookId: string, title: string, body: unknown = page()): Promise<Item> {
  const { command, page: made } = createCreatePageCommand(db.platform, notebookId);
  await run(command);
  const { title: t0, body: b0 } = made;
  await run(createSavePageCommand(db.platform, made.id, { title: t0, body: b0 }, { title, body }));
  return item(made.id);
}
const titles = (notebookId: string): string[] =>
  (
    pagesByNotebook(useLibraryStore.getState().items, usePlaygroundStore.getState().notebooks).get(
      notebookId,
    ) ?? []
  ).map((p) => p.title);

function addPicture(id: string, notebookId: string | null): void {
  db.run(
    `INSERT INTO items (id, kind, title, status, notebook_id, created_at, updated_at)
     VALUES (?1, 'image', ?1, 'ok', ?2, 'now', 'now')`,
    [id, notebookId],
  );
  db.open('lib');
}

beforeEach(async () => {
  db = await dbPlatform();
  useHistoryStore.setState({ past: [], future: [] });
  await loadPlayground(db.platform);
});

describe('notebooks', () => {
  it('keeps pages in order and out of the library', async () => {
    const id = await newNotebook('Figma');
    const first = await newPage(id, 'One');
    await newPage(id, 'Two');
    expect(isInLibrary(first)).toBe(false);
    expect(titles(id)).toEqual(['One', 'Two']);
    await run(createMovePageCommand(db.platform, item(first.id), 1));
    expect(titles(id)).toEqual(['Two', 'One']);
    const other = await newNotebook('Blender');
    await run(createMovePageToCommand(db.platform, item(first.id), other));
    expect([titles(id), titles(other)]).toEqual([['Two'], ['One']]);
    await undo();
    expect(titles(id)).toEqual(['Two', 'One']);
  });

  it('saves the text for the search and undoes a visit at once', async () => {
    const id = await newNotebook('Figma');
    const p = await newPage(id, 'One', page(text('Auto layout'), name('x', 'Poster')));
    expect(db.select('SELECT title, body_text FROM items')).toEqual([
      { title: 'One', body_text: 'Auto layout\n\nPoster' },
    ]);
    await undo();
    expect(item(p.id)).toMatchObject({ title: '', bodyText: '' });
  });

  it('connects a page to what is on it', async () => {
    const id = await newNotebook('Figma');
    const body = page(show('a'), { type: 'bulletList', content: [name('b', 'B')] }, show('a'));
    const p = await newPage(id, 'One', body);
    expect(itemsOnPage(p.body)).toEqual(['a', 'b']);
    expect(pageConnections([p]).map((c) => [c.fromId, c.toId])).toEqual([
      [p.id, 'a'],
      [p.id, 'b'],
    ]);
  });

  it('collects things from the library on one page of a notebook', async () => {
    addPicture('a', null);
    addPicture('b', null);
    const id = await newNotebook('Branding');
    await run(createPutInNotebookCommand(db.platform, id, ['a']));
    await run(createPutInNotebookCommand(db.platform, id, ['a', 'b']));
    expect(titles(id)).toEqual(['Collected']);
    const collected = () =>
      [...useLibraryStore.getState().items.values()].find((i) => i.title === 'Collected')!;
    expect(itemsOnPage(collected().body)).toEqual(['a', 'b']);
    await run(createTakeOffPageCommand(db.platform, collected(), ['a']));
    expect(itemsOnPage(collected().body)).toEqual(['b']);
    await undo();
    expect(itemsOnPage(collected().body)).toEqual(['a', 'b']);
  });

  it('makes the notebook too, in one step', async () => {
    addPicture('a', null);
    await run(createPutInNewNotebookCommand(db.platform, 'Branding', ['a']));
    const live = () => db.select('SELECT name FROM notebooks WHERE deleted_at IS NULL');
    expect(live()).toEqual([{ name: 'Branding' }]);
    await undo();
    expect(live()).toEqual([]);
    expect(db.select(`SELECT id FROM items WHERE kind = 'note' AND deleted_at IS NULL`)).toEqual(
      [],
    );
  });

  it('takes only its own pictures to the Trash, and brings them back', async () => {
    const id = await newNotebook('Figma');
    addPicture('mine', id);
    addPicture('shared', id);
    addPicture('library', null);
    const p = await newPage(id, 'One', page(show('mine'), show('shared'), show('library')));
    await newPage(id, 'Two', page(show('shared')));
    await run(createTrashPageCommand(db.platform, item(p.id)));
    const trashed = [...useLibraryStore.getState().items.values()].filter((i) => i.deletedAt);
    expect(trashed.map((i) => i.id).sort()).toEqual([p.id, 'mine'].sort());
    expect(withPageItems([p.id], trashed)).toEqual([p.id, 'mine']);
    await undo();
    expect(item('mine').deletedAt).toBeNull();
  });

  it('shows the beginning of a page on its card, whatever is on it', async () => {
    const body = page(
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Start' }] },
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: true }, content: [text('Frame')] },
          { type: 'taskItem', attrs: { checked: false }, content: [text('Padding')] },
        ],
      },
      show('a'),
      {
        type: 'details',
        attrs: { open: false },
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Keys' }] },
          { type: 'detailsContent', content: [text('Shift A')] },
        ],
      },
    );
    addPicture('a', null);
    const p = await newPage(await newNotebook('Figma'), 'One', body);
    const cache = { url: (key: string) => key } as Platform['cache'];
    const card = itemToCard(p, { itemId: p.id } as Placement, { ...db.platform, cache });
    expect(card.noteText).toBeNull(); // drawn as a preview of its own
    expect(card.page).toMatchObject({
      title: 'One',
      notebook: 'Figma',
      picture: 't512/a',
    });
    expect(card.page?.text).toMatch(/^Start .*Frame.*Shift A$/);
    expect(noteBodyToPlainText(body)).toContain('Shift A');
  });

  it('takes a note from the map into the notebook that was used last, and back', async () => {
    await newPage(await newNotebook('Old'), 'One');
    db.run(`INSERT INTO items (id, kind, title, status, created_at, updated_at)
            VALUES ('n', 'note', 'Idea', 'ok', '2026', '2026')`);
    db.run(`INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
            VALUES ('lib', 'n', 1, 2, 3, 4, 0, '2026')`);
    db.open('lib');
    const { command, notebook } = createNotesToNotebookCommand(db.platform, ['n'], 'lib');
    expect(notebook.name).toBe('Old');
    await run(command);
    const pages = pagesByNotebook(
      useLibraryStore.getState().items,
      usePlaygroundStore.getState().notebooks,
    ).get(notebook.id);
    expect(pages?.map((p) => p.title)).toEqual(['One', 'Idea']);
    expect(db.select(`SELECT * FROM placements WHERE item_id = 'n'`)).toEqual([]);
    await undo();
    expect(item('n').notebookId).toBeNull();
    expect(db.select(`SELECT x FROM placements WHERE item_id = 'n'`)).toEqual([{ x: 1 }]);
  });
});
