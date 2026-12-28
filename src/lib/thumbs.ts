import type { Platform } from '@/platform/types';
import type { Item } from '@/state/types';

/** Synced items can be on screen before their thumbnail is here; the request for it has failed by
 * then. A small addition to the version makes a new URL of it. */
const arrivals = new Map<string, number>();
export function thumbArrived(itemId: string): void {
  arrivals.set(itemId, (arrivals.get(itemId) ?? 0) + 0.001);
}
export function thumbVersion(item: Pick<Item, 'id' | 'thumbV'>): number {
  return (item.thumbV ?? 0) + (arrivals.get(item.id) ?? 0);
}

/** The URL of an item's cached thumbnail. `thumbV` goes into the URL (Patch 1 · F1), so a thumbnail
 * that was re-made (a font preview change, a PDF cover page) is a new URL and never shows stale. */
export function thumbUrl(
  platform: Platform,
  item: Pick<Item, 'id' | 'thumbV'>,
  size: 128 | 512,
): string {
  return platform.cache.url(`t${size}/${item.id}`, thumbVersion(item));
}
