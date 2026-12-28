/// <reference lib="webworker" />
import { MEDIA_CACHE, mediaKey, ORIGINALS, rangeResponse, THUMB_CACHE } from '@/platform/web/paths';

declare const self: ServiceWorkerGlobalScope;
declare const __PRECACHE__: string[];
declare const __SW_VERSION__: string;

/** Between the web app and the network: the app opens without a connection, and pictures and
 * videos come from this device when they are on it. */

const APP_CACHE = `designspace-app-${__SW_VERSION__}`;
/** Pictures up to this size stay on the device after they were opened. Videos only when kept. */
const KEEP_UP_TO = 20 * 1024 * 1024;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_CACHE);
      // From the server, not from the browser's own cache, which may still hold an old page.
      await cache.addAll(__PRECACHE__.map((url) => new Request(url, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // An open page may still ask for a file of the version before this one: keep that too.
      const old = (await caches.keys()).filter(
        (k) => k.startsWith('designspace-app-') && k !== APP_CACHE,
      );
      await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  const media = /^\/_media\/([0-9a-f]{64})/.exec(url.pathname);
  if (media) event.respondWith(serveMedia(event, media[1]));
  else if (url.pathname.startsWith('/_thumb/')) event.respondWith(serveThumb(event));
  else event.respondWith(serveApp(request));
});

async function serveApp(request: Request): Promise<Response> {
  const cache = await caches.open(APP_CACHE);
  const wanted = request.mode === 'navigate' ? '/' : request;
  return (
    (await cache.match(wanted, { ignoreVary: true })) ??
    (await caches.match(wanted, { ignoreVary: true })) ??
    fetch(request)
  );
}

async function serveThumb(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const cache = await caches.open(THUMB_CACHE);
  const own = await cache.match(request);
  if (own) return own;
  let response: Response | null = null;
  try {
    response = await fetch(request);
  } catch {
    // No connection.
  }
  if (response?.ok) {
    // "Immutable" is the Worker's word for: exactly the version that was asked for.
    if (response.headers.get('Cache-Control')?.includes('immutable'))
      event.waitUntil(cache.put(request, response.clone()));
    return response;
  }
  // An older preview is better than none.
  return (await cache.match(request, { ignoreSearch: true })) ?? response ?? unavailable();
}

async function original(hash: string): Promise<File | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(ORIGINALS);
    return await (await folder.getFileHandle(hash)).getFile();
  } catch {
    return null;
  }
}

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  pdf: 'application/pdf',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

async function serveMedia(event: FetchEvent, hash: string): Promise<Response> {
  const { request } = event;
  const range = request.headers.get('Range');
  const extension = /\.(\w+)$/.exec(new URL(request.url).pathname)?.[1]?.toLowerCase() ?? '';
  const file = await original(hash);
  if (file) return rangeResponse(file, range, TYPES[extension] ?? '');

  const cache = await caches.open(MEDIA_CACHE);
  const key = mediaKey(hash);
  const kept = await cache.match(key);
  if (kept) return rangeResponse(await kept.blob(), range, kept.headers.get('Content-Type') ?? '');

  let response: Response;
  try {
    response = await fetch(request);
  } catch {
    return unavailable();
  }
  const type = response.headers.get('Content-Type') ?? '';
  const size = Number(response.headers.get('Content-Length') ?? Infinity);
  if (response.status === 200 && /^(image|font)\//.test(type) && size <= KEEP_UP_TO)
    event.waitUntil(cache.put(key, response.clone()).catch(() => undefined)); // no room: fine
  return response;
}

function unavailable(): Response {
  return new Response(null, { status: 503, statusText: 'Not on this device' });
}
