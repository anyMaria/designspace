/** Where the web app keeps things on the device, shared with the service worker. */

/** Folder in the private file system: originals waiting to reach the PC, by SHA-256. */
export const ORIGINALS = 'originals';
/** Cache Storage: previews, and lighter copies or originals that were opened or kept. */
export const THUMB_CACHE = 'designspace-thumbs-1';
export const MEDIA_CACHE = 'designspace-media-1';

export function thumbUrl(itemId: string, size: string, version: number): string {
  return `/_thumb/${itemId}/${size}?v=${version}`;
}
/** The key under which a file is kept, whatever its extension. */
export function mediaKey(hash: string): string {
  return `/_media/${hash}`;
}

/** Answers a request for (part of) a file, as videos ask for it. */
export function rangeResponse(file: Blob, range: string | null, type: string): Response {
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': type || 'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  });
  const match = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!match || (!match[1] && !match[2])) {
    headers.set('Content-Length', String(file.size));
    return new Response(file, { headers });
  }
  let start = match[1] ? Number(match[1]) : Math.max(0, file.size - Number(match[2]));
  let end = match[1] && match[2] ? Number(match[2]) : file.size - 1;
  start = Math.max(0, start);
  end = Math.min(file.size - 1, end);
  if (start > end) {
    headers.set('Content-Range', `bytes */${file.size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(file.slice(start, end + 1), { status: 206, headers });
}
