import type { Item } from '@/state/types';
import { hasOneVideo, isPost, isVideoPage } from './linkKinds';
import { parseHttpUrl } from './urlDetect';

/** A link to a video or post that is only a link so far: `wanted` when its files are on their way.
 * `null` for everything else, and for a page that turned out to have nothing to get. */
export function linkState(
  item: Pick<Item, 'kind' | 'url' | 'linkMeta' | 'deletedAt'>,
): 'wanted' | 'link' | null {
  const url = item.kind === 'link' && !item.deletedAt && item.url ? parseHttpUrl(item.url) : null;
  if (!url) return null;
  const { files, filesProblem } = item.linkMeta ?? {};
  if (files === 'wanted') return 'wanted';
  if (files === 'failed' && filesProblem?.code === 'nothing' && !isPost(url) && !hasOneVideo(url))
    return null;
  return files === 'failed' || isVideoPage(url) ? 'link' : null;
}
