import type { DbRow, Platform } from '@/platform/types';
import { MEDIA_CACHE, mediaKey, THUMB_CACHE, thumbUrl } from '@/platform/web/paths';
import { gateOf } from '@/sync/gate';

/** What this device keeps of the library's files besides originals it added itself: every preview,
 * so browsing works without a connection, and whatever was opened lately or asked to stay. */

const AT_ONCE = 4;
const SIZES = ['t128', 't512'];
/** Opened pictures that nobody asked to keep: the oldest go first above this. */
const LATELY_OPENED = 500 * 1024 * 1024;

let fetching: Promise<void> | null = null;

/** Fetches the previews this device doesn't have, and drops those of older versions. */
export function fetchPreviews(platform: Platform): Promise<void> {
  fetching ??= run(platform).finally(() => (fetching = null));
  return fetching;
}

async function run(platform: Platform): Promise<void> {
  const cache = await caches.open(THUMB_CACHE);
  const rows = await platform.db.select<DbRow>(
    `SELECT id, thumb_v FROM items WHERE deleted_at IS NULL AND thumb_v > 0
     ORDER BY created_at DESC`,
  );
  const wanted = new Set(
    rows.flatMap((r) => SIZES.map((size) => thumbUrl(String(r.id), size, Number(r.thumb_v)))),
  );
  const requests = await cache.keys();
  const here = new Set(requests.map((r) => r.url.slice(location.origin.length)));
  const missing = [...wanted].filter((url) => !here.has(url));

  let offline = false;
  const worker = async (): Promise<void> => {
    for (;;) {
      const url = missing.pop();
      if (!url || offline) return;
      try {
        // The service worker stores it.
        const response = await fetch(url);
        await response.arrayBuffer();
        if (response.ok) here.add(url);
        else if (response.status !== 404) offline = true;
      } catch {
        offline = true;
      }
    }
  };
  missing.reverse(); // newest first
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  const versions = new Map(rows.map((r) => [String(r.id), Number(r.thumb_v)]));
  for (const request of requests) {
    const url = new URL(request.url);
    const [, , id, size] = url.pathname.split('/');
    const version = versions.get(id);
    if (version === undefined || wanted.has(url.pathname + url.search)) continue;
    // "trow" is only fetched when a list shows it.
    const newer = !SIZES.includes(size) || here.has(thumbUrl(id, size, version));
    if (newer && Number(url.searchParams.get('v')) < version) await cache.delete(request);
  }
}

export async function isKept(platform: Platform, hash: string): Promise<boolean> {
  const rows = await platform.db.select('SELECT 1 FROM cloud_files WHERE hash = ? AND keep = 1', [
    hash,
  ]);
  return rows.length > 0;
}

/** "Keep on this device": the lighter copy stays, for when there is no connection. */
export async function keepOnDevice(platform: Platform, hash: string, keep: boolean): Promise<void> {
  const cache = await caches.open(MEDIA_CACHE);
  const key = mediaKey(hash);
  if (keep && !(await cache.match(key))) {
    const response = await fetch(key);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // The service worker may be storing it too: the same bytes under the same name.
    await cache.put(key, response);
  }
  await gateOf(platform).quiet.execute('UPDATE cloud_files SET keep = ? WHERE hash = ?', [
    keep ? 1 : 0,
    hash,
  ]);
  if (!keep) await cache.delete(key);
}

export async function pruneMedia(platform: Platform): Promise<void> {
  const rows = await platform.db.select<DbRow>('SELECT hash FROM cloud_files WHERE keep = 1');
  const kept = new Set(rows.map((r) => mediaKey(String(r.hash))));
  const cache = await caches.open(MEDIA_CACHE);
  let total = 0;
  for (const request of [...(await cache.keys())].reverse()) {
    if (kept.has(new URL(request.url).pathname)) continue;
    const response = await cache.match(request);
    total += Number(response?.headers.get('Content-Length') ?? 0);
    if (total > LATELY_OPENED) await cache.delete(request);
  }
}

/** For the settings page. */
export async function deviceUsage(): Promise<{ used: number; safe: boolean }> {
  const { usage } = await navigator.storage.estimate();
  return { used: usage ?? 0, safe: await navigator.storage.persisted() };
}
