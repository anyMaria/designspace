import type { LinkMeta } from '@/platform/types';

/** Who made the post that a link leads to, from what the page says and from the address. */

/** Addresses that begin with the name of the account. */
const HANDLES: [host: RegExp, path: RegExp][] = [
  [/(^|\.)tiktok\.com$/, /^\/@([\w.-]+)/],
  [/(^|\.)threads\.(net|com)$/, /^\/@([\w.]+)/],
  [/(^|\.)youtube\.com$/, /^\/@([\w.-]+)/],
  [/(^|\.)(twitter|x)\.com$/, /^\/(\w+)\/status\//],
  [/(^|\.)instagram\.com$/, /^\/([\w.]+)\/(?:reels?|p|tv)\//],
];
/** `/i/status/…` is an address without a name. */
const NOT_A_NAME = new Set(['i', 'share']);

function handleIn(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  for (const [host, path] of HANDLES) {
    const found = host.test(url.hostname) ? path.exec(url.pathname)?.[1] : undefined;
    if (found && !NOT_A_NAME.has(found)) return found;
  }
  return null;
}

/** Instagram only says it in words: `Ana on Instagram: "…"`, `12 likes, 3 comments - ana.b on May 1`,
 * `Ana (@ana.b) • Instagram reel`. */
function fromInstagram({ title, description }: Pick<LinkMeta, 'title' | 'description'>): {
  name?: string;
  handle?: string;
} {
  const both = /^(.{1,100}?) \(@([\w.]+)\)/.exec(title ?? '');
  if (both) return { name: both[1], handle: both[2] };
  return {
    name: /^(.{1,100}?) on Instagram\b/.exec(title ?? '')?.[1],
    handle: /^[^-"]{1,80} - ([\w.]+) on /.exec(description ?? '')?.[1],
  };
}

export function creatorOf(
  address: string,
  meta: Pick<LinkMeta, 'title' | 'description' | 'finalUrl' | 'author'> | null,
): string | null {
  const instagram =
    meta && /(^|\.)instagram\.com$/.test(hostOf(meta.finalUrl || address))
      ? fromInstagram(meta)
      : {};
  const name = meta?.author?.trim() || instagram.name?.trim();
  const handle = instagram.handle ?? handleIn(meta?.finalUrl ?? '') ?? handleIn(address);
  if (!name) return handle ? `@${handle}` : null;
  const same = name.replace(/^@/, '').toLowerCase() === handle?.toLowerCase();
  return handle && !same ? `${name} (@${handle})` : name;
}

function hostOf(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return '';
  }
}
