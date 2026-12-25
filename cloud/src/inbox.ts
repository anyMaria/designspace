import { CLAIM_TTL, type Device, type Env } from './env';
import { removeFiles, reserve, serveFile } from './files';
import { ApiError, int, json, optStr, readJson } from './http';

/** What the Apple Shortcut sends waits here until the Windows app (or an open phone) turns it into
 * a real item: only a device can hash a big file and place it on the map. */

interface InboxRow {
  id: string;
  file_key: string | null;
  name: string | null;
  type: string | null;
  size: number | null;
  text: string | null;
}

const MAX_SHARED = 3 * 1024 * 1024;
// eslint-disable-next-line no-control-regex -- an address ends where such a character is
const ADDRESS = /https?:\/\/[^\s<>"'\\\x00-\x1f\x7f-\uffff]+/g;

/** An app on an iPhone shares a link in one of many shapes: plain text, a small file that holds the
 * address, or the page itself. */
async function sharedText(request: Request): Promise<string | null> {
  const named = request.headers.get('X-Link')?.trim() ?? '';
  if (/^https?:\/\/\S+$/.test(named) && named.length < 4000) return named;
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_SHARED) return null;
  const text = new TextDecoder().decode(await request.arrayBuffer()).trim();
  if (/<html|<head|<!doctype html/i.test(text)) {
    const tag =
      /<(?:meta|link)\b[^>]*(?:property=["']og:url["']|rel=["']canonical["'])[^>]*>/i.exec(
        text,
      )?.[0];
    const address = /(?:content|href)=["'](https?:[^"']+)["']/i.exec(tag ?? '')?.[1];
    return address?.replace(/&amp;/g, '&') ?? null;
  }
  // A property list (.webloc) also names Apple's own page about them.
  if (/^(bplist|<\?xml)/.test(text))
    return (
      text
        .match(ADDRESS)
        ?.find((a) => !a.includes('apple.com/DTDs'))
        ?.replace(/&amp;/g, '&') ?? null
    );
  // eslint-disable-next-line no-control-regex -- what is not text at all
  if (/[\x00-\x08\ufffd]/.test(text)) return null;
  return text.slice(0, 20_000) || null;
}

/** The link behind the "?" of the Shortcut's address. The Shortcuts app puts it there as it is, with
 * its own "?" and "&", or encoded, and some apps share a sentence around it. */
export function linkAfter(address: string): string | null {
  const at = address.indexOf('?');
  const raw = at < 0 ? '' : address.slice(at + 1);
  let link: string | undefined;
  const start = raw.search(/https?:\/\//i);
  if (start >= 0) {
    // A link on its own may hold a %20; in a sentence, a space ends it.
    link = raw.slice(start).split(start === 0 ? /%0[AD]/i : /%0[AD]|%20|\+/i)[0];
  } else {
    try {
      link = decodeURIComponent(raw).match(ADDRESS)?.[0];
    } catch {
      return null;
    }
  }
  return link && link.length < 4000 && URL.canParse(link) ? link : null;
}

/** GET /api/send/<key>?<link>, or POST with a file as well. */
export async function addLink(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  const link = linkAfter(request.url);
  if (link) return addText(env, link, now);
  if (request.method === 'POST') return addToInbox(request, env, device, now);
  throw new ApiError(400, 'no_link');
}

async function addText(env: Env, text: string, now: number): Promise<Response> {
  await env.DB.prepare('INSERT INTO inbox (id, text, created_at) VALUES (?, ?, ?)')
    .bind(crypto.randomUUID(), text, now)
    .run();
  return json({ ok: true });
}

/** POST /api/inbox: a file as the request's body, or JSON { text } with a link or some words. */
export async function addToInbox(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json') {
    const text = optStr((await readJson(request)).text, 20_000);
    if (!text) throw new ApiError(400, 'empty');
    return addText(env, text, now);
  }
  if (!/^(image|video|font)\/|^application\/pdf$/.test(type)) {
    const text = await sharedText(request);
    if (!text) throw new ApiError(415, 'bad_type');
    return addText(env, text, now);
  }
  const size = int(request.headers.get('Content-Length') ?? '', 'bad_size');
  if (size === 0 || !request.body) throw new ApiError(400, 'empty');
  const encodedName = optStr(request.headers.get('X-Name'), 900);
  let name: string | null;
  try {
    name = encodedName ? decodeURIComponent(encodedName) : null;
  } catch {
    name = encodedName;
  }
  const id = crypto.randomUUID();
  const key = `i/${id}`;
  await reserve(env, { key, size, type, name, purpose: null }, device, now);
  try {
    await env.FILES.put(key, request.body, { httpMetadata: { contentType: type } });
  } catch (err) {
    await removeFiles(env, [key]);
    throw err;
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE files SET state = 'ready' WHERE key = ?").bind(key),
    env.DB.prepare(
      'INSERT INTO inbox (id, file_key, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(id, key, name, type, size, now),
  ]);
  return json({ ok: true });
}

/** POST /api/inbox/<id>/claim: one device at a time; a device that stopped half-way loses it. */
export async function claimInbox(
  env: Env,
  device: Device,
  id: string,
  now: number,
): Promise<Response> {
  const row = await env.DB.prepare(
    `UPDATE inbox SET claimed_by = ?1, claimed_at = ?2
     WHERE id = ?3 AND (claimed_at IS NULL OR claimed_at < ?4 OR claimed_by = ?1)
     RETURNING id, file_key, name, type, size, text`,
  )
    .bind(device.id, now, id, now - CLAIM_TTL)
    .first<InboxRow>();
  if (!row) throw new ApiError(409, 'taken');
  return json({ id: row.id, name: row.name, type: row.type, size: row.size, text: row.text });
}

export async function inboxFile(request: Request, env: Env, id: string): Promise<Response> {
  const found = await serveFile(request, env, `i/${id}`, false);
  if (!found) throw new ApiError(404, 'not_online');
  return found;
}

/** DELETE /api/inbox/<id>: it is an item now. Only the device that claimed it can say so. */
export async function finishInbox(env: Env, device: Device, id: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT file_key FROM inbox WHERE id = ? AND claimed_by = ?')
    .bind(id, device.id)
    .first<{ file_key: string | null }>();
  if (!row) return json({ ok: true });
  if (row.file_key) await removeFiles(env, [row.file_key]);
  await env.DB.prepare('DELETE FROM inbox WHERE id = ?').bind(id).run();
  return json({ ok: true });
}
