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

/** POST /api/inbox: a file as the request's body, or JSON { text } with a link or some words. */
export async function addToInbox(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  const id = crypto.randomUUID();
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json') {
    const text = optStr((await readJson(request)).text, 20_000);
    if (!text) throw new ApiError(400, 'empty');
    await env.DB.prepare('INSERT INTO inbox (id, text, created_at) VALUES (?, ?, ?)')
      .bind(id, text, now)
      .run();
    return json({ ok: true });
  }
  if (!/^(image|video|font)\/|^application\/pdf$/.test(type)) throw new ApiError(415, 'bad_type');
  const size = int(request.headers.get('Content-Length') ?? '', 'bad_size');
  if (size === 0 || !request.body) throw new ApiError(400, 'empty');
  const encodedName = optStr(request.headers.get('X-Name'), 900);
  let name: string | null = null;
  try {
    name = encodedName ? decodeURIComponent(encodedName) : null;
  } catch {
    name = encodedName;
  }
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
