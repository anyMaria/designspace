import { detectMediaKind } from './fileKinds';
import { parseHttpUrl } from './urlDetect';

/** What a link can give besides its address (docs/PATCH_4_PLAN.md, part 1). */

/** The address names a video, PDF, … itself: the app downloads it. Pictures have their own, older
 * way in (`looksLikeImageUrl`). */
export function leadsToFile(url: URL): boolean {
  const kind = detectMediaKind(url.pathname.split('/').pop() ?? '');
  return kind === 'video' || kind === 'pdf';
}

/** Posts that are a video or a set of pictures, which JDownloader is asked for by itself. Other
 * pages can hold a video too (a long YouTube talk), but there the owner asks for it. */
const POSTS: [host: RegExp, path: RegExp][] = [
  [/(^|\.)instagram\.com$/, /^\/([\w.]+\/)?(reels?|p|tv)\/[\w-]+/],
  [/(^|\.)tiktok\.com$/, /^\/(@[\w.-]+\/(video|photo)\/\d+|t\/\w+)/],
  [/^v[mt]\.tiktok\.com$/, /^\/\w+/],
  [/(^|\.)youtube\.com$/, /^\/shorts\/[\w-]+/],
  [/(^|\.)facebook\.com$/, /^\/(reel|share\/r)\/\w+/],
];

export function isPost(url: URL): boolean {
  return POSTS.some(([host, path]) => host.test(url.hostname) && path.test(url.pathname));
}

/** Every address in a text that holds nothing but addresses, one or many; otherwise none, because
 * a sentence with a link in it is a note. */
export function linksOnly(text: string): URL[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const urls = words.map(parseHttpUrl).filter((u) => u !== null);
  if (urls.length !== words.length) return [];
  return [...new Map(urls.map((u) => [linkKey(u), u])).values()];
}

const TRACKING = /^(utm_\w+|igsh|igshid|img_index|fbclid|gclid|si|_r|_t|is_from_webapp)$/;

/** The same for two addresses of the same page, whatever was added to them for tracking. */
export function linkKey(url: URL): string {
  const params = [...url.searchParams].filter(([name]) => !TRACKING.test(name)).sort();
  const query = new URLSearchParams(params).toString();
  const host = url.hostname.replace(/^(www|m)\./, '');
  return `${host}${url.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}${url.hash}`;
}
