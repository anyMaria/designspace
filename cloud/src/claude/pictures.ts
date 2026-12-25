import type { SentPicture } from '../../../src/sync/claudeTypes';
import { newId } from '../../../src/lib/ids';
import type { Env } from '../env';
import { removeFiles, reserve } from '../files';
import { ApiError } from '../http';

/** The Worker fetches a picture only when Claude was asked to add it. */

const MAX_BYTES = 20 * 1024 * 1024;
const WAIT_MS = 20_000;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

/** Why a picture couldn't be added, in words that Claude can pass on. */
export class PictureError extends Error {}

/** A public web address, or null. */
export function webAddress(value: unknown, own: string): URL | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const { hostname } = url;
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  // Names only: numbers and local names lead to machines, not to pages.
  if (!/\.[a-z][a-z0-9-]*$/i.test(hostname) || /\.(local|internal|localhost)$/i.test(hostname))
    return null;
  return hostname === new URL(own).hostname ? null : url;
}

async function readUpTo(response: Response, max: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new PictureError('the picture is larger than 20 MB');
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}

function lastPart(url: URL): string {
  const last = (url.pathname.split('/').pop() ?? '').replace(/\.\w{1,5}$/, '');
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function nameFor(url: URL, title: string, extension: string): string {
  const last = lastPart(url);
  // eslint-disable-next-line no-control-regex -- characters that a file name can't have
  const clean = (title || last || url.hostname).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim();
  return `${clean.slice(0, 80) || 'Picture'}.${extension}`;
}

/** Fetches a picture and keeps it until a device takes it. */
export async function keepPicture(
  env: Env,
  address: unknown,
  { title, source, own, now }: { title: string; source?: string; own: string; now: number },
): Promise<SentPicture> {
  const url = webAddress(address, own);
  if (!url) throw new PictureError('that is not a web address');
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*' },
      signal: AbortSignal.timeout(WAIT_MS),
    });
  } catch {
    throw new PictureError('the site did not answer');
  }
  if (!response.ok || !response.body)
    throw new PictureError(`the site refused it (${response.status})`);
  const type = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  const extension = EXTENSIONS[type];
  if (!extension) {
    await response.body.cancel();
    throw new PictureError(
      type === 'text/html'
        ? 'this is the address of a page, not of a picture'
        : 'it is not a JPEG, PNG, WebP, GIF or AVIF picture',
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = await readUpTo(response, MAX_BYTES);
  } catch (err) {
    throw err instanceof PictureError ? err : new PictureError('the picture did not arrive whole');
  }
  if (bytes.byteLength === 0) throw new PictureError('the picture is empty');

  const file = crypto.randomUUID();
  const key = `i/${file}`;
  const name = nameFor(url, title, extension);
  try {
    await reserve(
      env,
      { key, size: bytes.byteLength, type, name, purpose: null },
      { id: 'claude' },
      now,
    );
  } catch (err) {
    if (err instanceof ApiError && err.code === 'storage_full')
      throw new PictureError('there is no room left on Cloudflare');
    throw err;
  }
  try {
    await env.FILES.put(key, bytes, { httpMetadata: { contentType: type } });
  } catch (err) {
    await removeFiles(env, [key]);
    throw err;
  }
  await env.DB.prepare("UPDATE files SET state = 'ready' WHERE key = ?").bind(key).run();
  return { id: newId(), file, name, type, title, ...(source ? { source } : {}) };
}
