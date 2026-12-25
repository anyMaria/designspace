import type { Item } from '@/state/types';
import { parseHttpUrl } from './urlDetect';

/** The page an item came from: a link's own address, or the link that a video was made from. */
export function sourceOf(item: Pick<Item, 'url' | 'sourceUrl'>): URL | null {
  const address = item.url ?? item.sourceUrl;
  return address ? parseHttpUrl(address) : null;
}

/** What the author wrote with a post, or the owner's own description. */
export function captionOf(item: Pick<Item, 'descriptionText' | 'linkMeta'>): string {
  const words = item.descriptionText?.trim() || item.linkMeta?.description?.trim() || '';
  return words.replace(/\n{2,}/g, '\n');
}
