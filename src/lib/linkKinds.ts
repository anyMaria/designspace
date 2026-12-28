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
  [/(^|\.)instagram\.com$/, /^\/share\/[\w-]+/],
  [/(^|\.)tiktok\.com$/, /^\/(@[\w.-]+\/(video|photo)\/\d+|t\/\w+)/],
  [/^v[mt]\.tiktok\.com$/, /^\/\w+/],
  [/(^|\.)youtube\.com$/, /^\/shorts\/[\w-]+/],
  [/(^|\.)facebook\.com$/, /^\/(reel|share\/[rv])\/\w+/],
];

/** Pages that are there for a video, short or long, or that often have one or pictures. They are
 * tried by themselves too, but when there is nothing to get it is no failure worth a message. */
const VIDEO_PAGES: [host: RegExp, path: RegExp][] = [
  [/(^|\.)youtube\.com$/, /^\/(watch|live\/[\w-]+)$/],
  [/^youtu\.be$/, /^\/[\w-]+/],
  [/(^|\.)vimeo\.com$/, /^\/([\w/]+\/)?\d+/],
  [/(^|\.)dailymotion\.com$/, /^\/video\/\w+/],
  [/^clips\.twitch\.tv$/, /^\/[\w-]+/],
  [/(^|\.)(twitter|x)\.com$/, /^\/\w+\/status\/\d+/],
  [/(^|\.)threads\.(net|com)$/, /^\/@[\w.]+\/post\/[\w-]+/],
  [/(^|\.)pinterest\.[a-z.]+$/, /^\/pin\/[\w-]+/],
  [/^pin\.it$/, /^\/\w+/],
  [/(^|\.)reddit\.com$/, /^\/r\/\w+\/(comments|s)\/\w+/],
  [/(^|\.)facebook\.com$/, /^\/(watch\b|[\w.]+\/videos\/)/],
  [/^fb\.watch$/, /^\/[\w-]+/],
];

/** Pages with one video on them, where a picture alone is only its preview. */
const ONE_VIDEO: [host: RegExp, path: RegExp][] = [
  [/(^|\.)youtube\.com$/, /^\/(watch$|(live|shorts)\/)/],
  [/^youtu\.be$/, /^\/[\w-]+/],
  [/(^|\.)vimeo\.com$/, /^\/([\w/]+\/)?\d+/],
  [/(^|\.)dailymotion\.com$/, /^\/video\//],
  [/^clips\.twitch\.tv$/, /^\/[\w-]+/],
  [/(^|\.)instagram\.com$/, /^\/([\w.]+\/)?(reels?|tv)\//],
  [/(^|\.)tiktok\.com$/, /^\/@[\w.-]+\/video\//],
  [/(^|\.)facebook\.com$/, /^\/(reel\/|watch\b|[\w.]+\/videos\/)/],
  [/^fb\.watch$/, /^\/[\w-]+/],
];

const matches = (list: [host: RegExp, path: RegExp][], url: URL): boolean =>
  list.some(([host, path]) => host.test(url.hostname) && path.test(url.pathname));

export function isPost(url: URL): boolean {
  return matches(POSTS, url);
}

/** Links whose video or pictures the app gets without being asked. */
export function isVideoPage(url: URL): boolean {
  return isPost(url) || matches(VIDEO_PAGES, url);
}

export function isYouTube(url: URL): boolean {
  return /(^|\.)youtube\.com$|^youtu\.be$/.test(url.hostname);
}

export function hasOneVideo(url: URL): boolean {
  return matches(ONE_VIDEO, url);
}

/** Which new links are converted without being asked: all that look like a video or post, all but
 * the pages of long videos (YouTube, Vimeo), which are often there to be watched later, or none. */
export type ConvertLinks = 'all' | 'posts' | 'ask';

export function convertsByItself(url: URL, which: ConvertLinks): boolean {
  if (which === 'ask') return false;
  if (leadsToFile(url) || isPost(url)) return true;
  return isVideoPage(url) && (which === 'all' || !hasOneVideo(url));
}

/** Pictures smaller than this on both sides are a site's icons and buttons, never a post. */
export const SMALLEST_PICTURE = 320;

/** Where sites send a visitor without an account, or one who has not agreed to cookies. It is not
 * the page that was asked for. */
export function isGate(asked: URL, answered: URL): boolean {
  if (isVideoPage(asked)) return !isVideoPage(answered);
  return (
    /^(consent|accounts?|login)\./.test(answered.hostname) && asked.hostname !== answered.hostname
  );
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

/** The address without what sites add to follow who shared it. */
export function cleanLink(url: URL): URL {
  const clean = new URL(url);
  for (const name of [...clean.searchParams.keys()])
    if (TRACKING.test(name)) clean.searchParams.delete(name);
  return clean;
}
