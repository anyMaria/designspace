import { normalize } from './normalize';
import type { Item, ManualConnection, Notebook } from '@/state/types';

/** Reading notebooks: which pages there are, and which items they show or name (Patch 4 · 3). */

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

const cache = new WeakMap<object, string[]>();
const NONE: string[] = [];

/** The items and pages that a page shows or names, each once. */
export function itemsOnPage(body: unknown): string[] {
  if (!body || typeof body !== 'object') return NONE;
  const known = cache.get(body);
  if (known) return known;
  const ids = new Set<string>();
  const walk = (node: JsonNode): void => {
    const id = node.attrs?.itemId;
    if ((node.type === 'libraryItem' || node.type === 'itemLink') && typeof id === 'string' && id)
      ids.add(id);
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  walk(body);
  const list = [...ids];
  cache.set(body, list);
  return list;
}

/** Whether something was written by hand on the page. */
export function hasDrawing(body: unknown): boolean {
  const { type, attrs, content } = (body ?? {}) as JsonNode;
  if (type === 'drawing') return Array.isArray(attrs?.strokes) && attrs.strokes.length > 0;
  return Array.isArray(content) && content.some(hasDrawing);
}

const isEmptyLine = (node: JsonNode | undefined): boolean =>
  node?.type === 'paragraph' && !node.content?.length;

/** The page with these items at its end, without the ones that are on it already. */
export function withItems(body: unknown, ids: string[]): unknown {
  const doc = body && typeof body === 'object' ? (body as JsonNode) : { type: 'doc' };
  const there = new Set(
    (doc.content ?? []).filter((n) => n.type === 'libraryItem').map((n) => n.attrs?.itemId),
  );
  const content = [...(doc.content ?? [])];
  while (isEmptyLine(content.at(-1))) content.pop();
  const more = ids.filter((id) => !there.has(id));
  return {
    ...doc,
    content: [
      ...content,
      ...more.map((itemId) => ({ type: 'libraryItem', attrs: { itemId, size: 'medium' } })),
      { type: 'paragraph' },
    ],
  };
}

/** The page without these items. Where one was named in a sentence, its name stays as text. */
export function withoutItems(body: unknown, ids: string[]): unknown {
  const isGone = (node: JsonNode): boolean => ids.includes(String(node.attrs?.itemId));
  const clean = (node: JsonNode): JsonNode => {
    if (!Array.isArray(node.content)) return node;
    const content = node.content.flatMap((child) => {
      if (child.type === 'libraryItem' && isGone(child)) return [];
      if (child.type === 'itemLink' && isGone(child)) {
        const text = child.attrs?.label;
        return typeof text === 'string' && text ? [{ type: 'text', text }] : [];
      }
      return [clean(child)];
    });
    // Everything that holds blocks holds at least one.
    const holdsBlocks = node.content.some((child) => child.type === 'libraryItem');
    return {
      ...node,
      content: content.length === 0 && holdsBlocks ? [{ type: 'paragraph' }] : content,
    };
  };
  return clean(body as JsonNode);
}

export function isPage(item: Pick<Item, 'kind' | 'notebookId'>): boolean {
  return item.kind === 'note' && !!item.notebookId;
}

/** The pages of every notebook that is not removed, in order. */
export function pagesByNotebook(
  items: ReadonlyMap<string, Item>,
  notebooks: ReadonlyMap<string, Notebook>,
): Map<string, Item[]> {
  const pages = new Map<string, Item[]>();
  for (const item of items.values()) {
    if (item.deletedAt || !isPage(item)) continue;
    const id = item.notebookId ?? '';
    if (!notebooks.get(id) || notebooks.get(id)?.deletedAt) continue;
    const list = pages.get(id);
    if (list) list.push(item);
    else pages.set(id, [item]);
  }
  for (const list of pages.values())
    list.sort((a, b) => (a.pageSort ?? 0) - (b.pageSort ?? 0) || (a.id < b.id ? -1 : 1));
  return pages;
}

/** The pages that show or name an item. */
export function pagesMentioning(
  id: string,
  items: ReadonlyMap<string, Item>,
  notebooks: ReadonlyMap<string, Notebook>,
): Item[] {
  if (notebooks.size === 0) return [];
  return [...pagesByNotebook(items, notebooks).values()]
    .flat()
    .filter((page) => page.id !== id && itemsOnPage(page.body).includes(id));
}

/** A page is connected to what is on it, without the owner drawing the line. */
export function pageConnections(items: Iterable<Item>): ManualConnection[] {
  const out: ManualConnection[] = [];
  for (const item of items) {
    if (item.deletedAt || !isPage(item)) continue;
    for (const toId of itemsOnPage(item.body))
      if (toId !== item.id)
        out.push({
          id: `${item.id}:${toId}`,
          fromId: item.id,
          toId,
          label: null,
          createdAt: item.createdAt,
        });
  }
  return out;
}

/** What is only on these pages and would be nowhere without them. */
export function onlyOnPages(
  pages: Item[],
  items: ReadonlyMap<string, Item>,
  candidates: string[] = pages.flatMap((p) => itemsOnPage(p.body)),
): string[] {
  const gone = new Set(pages.map((p) => p.id));
  const elsewhere = new Set<string>();
  for (const item of items.values())
    if (isPage(item) && !item.deletedAt && !gone.has(item.id))
      for (const id of itemsOnPage(item.body)) elsewhere.add(id);
  return [...new Set(candidates)].filter((id) => {
    const item = items.get(id);
    return !!item && !item.deletedAt && !!item.notebookId && !isPage(item) && !elsewhere.has(id);
  });
}

/** The pages that have every word, in the title or the text. */
export function pagesWith(pages: Item[], query: string): Item[] {
  const words = normalize(query).split(' ').filter(Boolean);
  return pages.filter((page) => {
    const text = normalize(`${page.title} ${page.bodyText ?? ''}`);
    return words.every((w) => text.includes(w));
  });
}

/** Restoring a page also restores the pictures that went to the Trash with it. */
export function withPageItems(ids: string[], trashed: Item[]): string[] {
  const inTrash = new Set(trashed.filter((i) => i.notebookId && !isPage(i)).map((i) => i.id));
  const pages = trashed.filter((i) => ids.includes(i.id) && isPage(i));
  const theirs = pages.flatMap((p) => itemsOnPage(p.body)).filter((id) => inTrash.has(id));
  return [...new Set([...ids, ...theirs])];
}
