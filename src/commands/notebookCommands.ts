import type { DbStatement, Platform } from '@/platform/types';
import { noteColorNames } from '@/design/tokens';
import { newId } from '@/lib/ids';
import { emptyNoteBody, noteBodyToPlainText } from '@/lib/noteText';
import { isPage, onlyOnPages, pagesByNotebook, withItems, withoutItems } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { Item, Notebook } from '@/state/types';
import { en } from '@/i18n/en';
import { createRemoveFromBoardCommand } from './boardCommands';
import { createCompositeCommand } from './composite';
import { createBulkSetItemFieldCommand, createTrashCommand } from './itemCommands';
import { added, createRowsCommand } from './rowCommands';
import type { Command } from './types';

const PUT = 'Add to a notebook';

/** The notebook that was used last, for what goes to "the notebook" without choosing one. */
export function lastNotebook(): Notebook | undefined {
  const live = [...usePlaygroundStore.getState().notebooks.values()].filter((n) => !n.deletedAt);
  const newest = [...useLibraryStore.getState().items.values()]
    .filter((i) => !i.deletedAt && isPage(i) && live.some((n) => n.id === i.notebookId))
    .reduce<Item | null>((a, b) => (a && a.updatedAt >= b.updatedAt ? a : b), null);
  return live.find((n) => n.id === newest?.notebookId) ?? live.sort((a, b) => a.sort - b.sort)[0];
}

/** Notes become pages at the end of a notebook, and leave the space that is open. Without a notebook,
 * a first one is made. */
export function createNotesToNotebookCommand(
  platform: Platform,
  noteIds: string[],
  boardId: string,
): { command: Command; notebook: Notebook } {
  const existing = lastNotebook();
  const made = existing
    ? null
    : createCreateNotebookCommand(platform, en.notebook.firstNotebook, nextNotebookColor());
  const notebook = existing ?? made!.notebook;
  const last = pagesOf(notebook.id).at(-1)?.pageSort ?? 0;
  const command = createCompositeCommand('Move to a notebook', [
    ...(made ? [made.command] : []),
    createBulkSetItemFieldCommand(platform, noteIds, 'notebookId', notebook.id),
    createBulkSetItemFieldCommand(platform, noteIds, 'originBoardId', null),
    ...noteIds.map((id, i) =>
      createBulkSetItemFieldCommand(platform, [id], 'pageSort', last + 1 + i),
    ),
    createRemoveFromBoardCommand(platform, boardId, noteIds),
  ]);
  return { command, notebook };
}

export function createCreateNotebookCommand(
  platform: Platform,
  name: string,
  color: string,
): { command: Command; notebook: Notebook } {
  const now = new Date().toISOString();
  const sorts = [...usePlaygroundStore.getState().notebooks.values()].map((n) => n.sort);
  const notebook: Notebook = {
    id: newId(),
    name,
    color,
    icon: null,
    coverId: null,
    sort: Math.max(0, ...sorts) + 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  return {
    command: createRowsCommand(platform, 'New notebook', [added('notebooks', notebook)]),
    notebook,
  };
}

function pagesOf(notebookId: string): Item[] {
  const { items } = useLibraryStore.getState();
  return pagesByNotebook(items, usePlaygroundStore.getState().notebooks).get(notebookId) ?? [];
}

/** A new page at the end of a notebook. It is on no map until the owner puts it on one. */
export function createCreatePageCommand(
  platform: Platform,
  notebookId: string,
  { title, body }: PageText = { title: '', body: emptyNoteBody() },
): { command: Command; page: Item } {
  const now = new Date().toISOString();
  const bodyText = noteBodyToPlainText(body);
  const page: Item = {
    id: newId(),
    kind: 'note',
    title,
    filePath: null,
    fileName: null,
    fileHash: null,
    fileSize: null,
    mime: null,
    width: null,
    height: null,
    artist: null,
    sourceUrl: null,
    why: null,
    palette: null,
    colorFamilies: null,
    phash: null,
    favorite: false,
    sortedAt: now,
    viewedAt: null,
    status: 'ok',
    derivedV: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    body,
    bodyText,
    color: 'cream',
    originBoardId: null,
    notebookId,
    pageSort: (pagesOf(notebookId).at(-1)?.pageSort ?? 0) + 1,
  };
  const command: Command = {
    label: 'New page',
    do: async () => {
      useLibraryStore.getState().upsertItem(page);
      await platform.db.execute(
        `INSERT INTO items
           (id, kind, title, status, derived_v, sorted_at, created_at, updated_at, body, body_text,
            color, notebook_id, page_sort)
         VALUES (?, 'note', ?, 'ok', 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          page.id,
          title,
          now,
          now,
          now,
          JSON.stringify(body),
          bodyText,
          page.color,
          notebookId,
          page.pageSort,
        ],
      );
    },
    undo: async () => {
      useLibraryStore.getState().removeItems([page.id]);
      await platform.db.execute('DELETE FROM items WHERE id = ?', [page.id]);
    },
  };
  return { command, page };
}

export interface PageText {
  title: string;
  body: unknown;
}

/** Saves what was written on a page. `before` is how the page was when it was opened, so all of the
 * writing of one visit is one undo step. */
export function createSavePageCommand(
  platform: Platform,
  pageId: string,
  before: PageText,
  after: PageText,
): Command {
  async function apply({ title, body }: PageText): Promise<void> {
    const page = useLibraryStore.getState().items.get(pageId);
    if (!page) return;
    const updatedAt = new Date().toISOString();
    const bodyText = noteBodyToPlainText(body);
    useLibraryStore.getState().upsertItem({ ...page, title, body, bodyText, updatedAt });
    const statement: DbStatement = {
      sql: 'UPDATE items SET title = ?, body = ?, body_text = ?, updated_at = ? WHERE id = ?',
      params: [title, JSON.stringify(body), bodyText, updatedAt, pageId],
    };
    await platform.db.batch([statement]);
  }
  return { label: 'Edit page', do: () => apply(after), undo: () => apply(before) };
}

/** A page goes to the Trash with the pictures that are only on it. */
export function createTrashPageCommand(platform: Platform, page: Item): Command {
  const media = onlyOnPages([page], useLibraryStore.getState().items);
  return { ...createTrashCommand(platform, [page.id, ...media]), label: 'Move page to Trash' };
}

export function createMovePageCommand(
  platform: Platform,
  page: Item,
  direction: -1 | 1,
): Command | null {
  const pages = pagesOf(page.notebookId ?? '');
  const other = pages[pages.findIndex((p) => p.id === page.id) + direction];
  if (!other) return null;
  const mine = page.pageSort ?? 0;
  const theirs = other.pageSort ?? 0;
  return createCompositeCommand('Move page', [
    createBulkSetItemFieldCommand(
      platform,
      [page.id],
      'pageSort',
      theirs === mine ? theirs + direction / 2 : theirs,
    ),
    createBulkSetItemFieldCommand(platform, [other.id], 'pageSort', mine),
  ]);
}

/** To the end of another notebook, with the pictures that are only on it. */
export function createMovePageToCommand(
  platform: Platform,
  page: Item,
  notebookId: string,
): Command {
  const media = onlyOnPages([page], useLibraryStore.getState().items);
  return createCompositeCommand('Move page', [
    createBulkSetItemFieldCommand(platform, [page.id, ...media], 'notebookId', notebookId),
    createBulkSetItemFieldCommand(
      platform,
      [page.id],
      'pageSort',
      (pagesOf(notebookId).at(-1)?.pageSort ?? 0) + 1,
    ),
  ]);
}

export function createPutOnPageCommand(platform: Platform, page: Item, ids: string[]): Command {
  const { title, body } = page;
  const after = { title, body: withItems(body, ids) };
  return { ...createSavePageCommand(platform, page.id, { title, body }, after), label: PUT };
}

/** Not on a page the owner chose: on the notebook's page for what was collected, which is made the
 * first time. */
export function createPutInNotebookCommand(
  platform: Platform,
  notebookId: string,
  ids: string[],
): Command {
  const page = pagesOf(notebookId).find((p) => p.title === en.notebook.collected);
  if (page) return createPutOnPageCommand(platform, page, ids);
  const text = { title: en.notebook.collected, body: withItems(null, ids) };
  return { ...createCreatePageCommand(platform, notebookId, text).command, label: PUT };
}

export function createPutInNewNotebookCommand(
  platform: Platform,
  name: string,
  ids: string[],
): Command {
  const { command, notebook } = createCreateNotebookCommand(platform, name, nextNotebookColor());
  return createCompositeCommand(PUT, [
    command,
    createPutInNotebookCommand(platform, notebook.id, ids),
  ]);
}

export function nextNotebookColor(): string {
  const count = [...usePlaygroundStore.getState().notebooks.values()].filter((n) => !n.deletedAt);
  return noteColorNames[count.length % noteColorNames.length];
}

export function createTakeOffPageCommand(platform: Platform, page: Item, ids: string[]): Command {
  const { title, body } = page;
  const after = { title, body: withoutItems(body, ids) };
  return {
    ...createSavePageCommand(platform, page.id, { title, body }, after),
    label: 'Take off a page',
  };
}
