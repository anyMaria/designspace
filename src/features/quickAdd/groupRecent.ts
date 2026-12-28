import type { Item } from '@/state/types';
import { sourceOf } from '@/lib/source';

const RECENT = 30;

/** What was just added: one thing, or all the pictures of one post. */
export interface Recent {
  /** The same before and after a link has become its video, so nothing typed gets lost. */
  key: string;
  items: Item[];
}

export function groupRecent(items: Iterable<Item>, since: string): Recent[] {
  const newest = [...items]
    .filter((i) => !i.deletedAt && i.createdAt >= since)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const groups = new Map<string, Recent>();
  for (const item of newest) {
    const key = item.partId ?? sourceOf(item)?.href ?? item.id;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, items: [item] });
  }
  return [...groups.values()].slice(0, RECENT);
}
