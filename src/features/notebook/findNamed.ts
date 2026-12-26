import { normalize } from '@/lib/normalize';
import { isPage } from '@/lib/pages';
import type { Item } from '@/state/types';

const MOST = 8;

/** Items and pages whose title has the words, the ones that start with them first. What is only on a
 * mood board can be named too; what was put on a page and is nowhere else can't. */
export function findNamed(items: Iterable<Item>, query: string, except: string): Item[] {
  const wanted = normalize(query);
  const found: { item: Item; rank: number }[] = [];
  for (const item of items) {
    if (item.deletedAt || item.id === except || !item.title) continue;
    if (!isPage(item) && item.notebookId) continue;
    const at = normalize(item.title).indexOf(wanted);
    if (at >= 0) found.push({ item, rank: (at === 0 ? 0 : 2) + (isPage(item) ? 0 : 1) });
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.item.updatedAt.localeCompare(a.item.updatedAt))
    .slice(0, MOST)
    .map((f) => f.item);
}
