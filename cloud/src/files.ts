import {
  PART_SIZE,
  REQUESTED_ORIGINAL_TTL,
  STALE_UPLOAD,
  STORAGE,
  type Device,
  type Env,
} from './env';
import { ApiError, int, json, optStr, readJson, str } from './http';

/** Every file has a key that says what it is:
 *   o/<sha256>            an original (waiting for the PC, or asked for by a phone)
 *   l/<sha256>            the lighter copy of the original with that hash
 *   t/<item id>/<v>-t512  a preview (also t128 and trow), `v` = the item's thumbnail version
 *   s/<name>              a snapshot of the library's data
 *   i/<id>                something sent by the Apple Shortcut, not an item yet */
const KEY =
  /^(?:[ol]\/[0-9a-f]{64}|t\/[0-9A-HJKMNP-TV-Z]{26}\/\d{1,9}-(?:t128|t512|trow)|s\/[0-9A-Za-z-]{1,80}|i\/[0-9a-f-]{36})$/;

export function checkKey(value: unknown): string {
  if (typeof value !== 'string' || !KEY.test(value)) throw new ApiError(400, 'bad_key');
  return value;
}

export interface FileRow {
  key: string;
  size: number;
  type: string;
  name: string | null;
  state: 'uploading' | 'ready' | 'done';
  purpose: string | null;
  upload_id: string | null;
  created_at: number;
  expires_at: number | null;
}

export function fileRow(env: Env, key: string): Promise<FileRow | null> {
  return env.DB.prepare('SELECT * FROM files WHERE key = ?').bind(key).first<FileRow>();
}

export interface NewFile {
  key: string;
  size: number;
  type: string;
  name: string | null;
  purpose: string | null;
}

/** Books room for a file before a byte arrives. In one statement, so two devices uploading at once
 * can't both take the last of the space. */
export async function reserve(
  env: Env,
  file: NewFile,
  device: Pick<Device, 'id'>,
  now: number,
): Promise<void> {
  const previous = await fileRow(env, file.key);
  if (previous?.upload_id) await abort(env, file.key, previous.upload_id);
  const freed = previous && previous.state !== 'done' ? previous.size : 0;
  const booked = await env.DB.prepare(
    'UPDATE state SET used = used - ?1 + ?2 WHERE used - ?1 + ?2 <= ?3 RETURNING used',
  )
    .bind(freed, file.size, STORAGE.stop)
    .first();
  if (!booked) throw new ApiError(507, 'storage_full');
  await env.DB.prepare(
    `INSERT OR REPLACE INTO files (key, size, type, name, state, purpose, device, created_at, expires_at)
     VALUES (?, ?, ?, ?, 'uploading', ?, ?, ?, ?)`,
  )
    .bind(
      file.key,
      file.size,
      file.type,
      file.name,
      file.purpose,
      device.id,
      now,
      file.purpose === 'request' ? now + REQUESTED_ORIGINAL_TTL : null,
    )
    .run();
}

async function abort(env: Env, key: string, uploadId: string): Promise<void> {
  try {
    await env.FILES.resumeMultipartUpload(key, uploadId).abort();
  } catch {
    // Already finished or cleaned up by R2 itself.
  }
}

async function markReady(env: Env, key: string): Promise<void> {
  const statements = [
    env.DB.prepare("UPDATE files SET state = 'ready', upload_id = NULL WHERE key = ?").bind(key),
  ];
  if (key.startsWith('o/'))
    statements.push(env.DB.prepare('DELETE FROM requests WHERE hash = ?').bind(key.slice(2)));
  await env.DB.batch(statements);
}

/** Removes files from the bucket first and from the list second: if it stops in between, the list
 * still knows about them and the next try finishes the job. `done` keeps a note that an original
 * reached the PC. */
export async function removeFiles(env: Env, keys: string[], done = false): Promise<void> {
  if (keys.length === 0) return;
  await env.FILES.delete(keys);
  const list = JSON.stringify(keys);
  const inList = 'key IN (SELECT value FROM json_each(?))';
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE state SET used = MAX(0, used - (
         SELECT COALESCE(SUM(size), 0) FROM files WHERE state <> 'done' AND ${inList}))`,
    ).bind(list),
    done
      ? env.DB.prepare(
          `UPDATE files SET state = 'done', size = 0, upload_id = NULL, expires_at = NULL WHERE ${inList}`,
        ).bind(list)
      : env.DB.prepare(`DELETE FROM files WHERE ${inList}`).bind(list),
  ]);
}

function purposeFor(key: string, device: Device): string | null {
  if (!key.startsWith('o/')) return null;
  // An original from the PC is there because a phone asked for it; from a phone, it waits for the PC.
  return device.kind === 'pc' ? 'request' : 'pickup';
}

function describe(input: Record<string, unknown>, device: Device): NewFile {
  const key = checkKey(input.key);
  if (key.startsWith('i/')) throw new ApiError(400, 'bad_key');
  return {
    key,
    size: int(input.size, 'bad_size'),
    type: optStr(input.type, 100) ?? 'application/octet-stream',
    name: optStr(input.name, 300),
    purpose: purposeFor(key, device),
  };
}

/** Whether an upload can be skipped because the file is already there (or has reached the PC). */
function alreadyThere(row: FileRow | null, purpose: string | null): boolean {
  if (!row) return false;
  if (row.key.startsWith('s/')) return false;
  if (row.state === 'ready') return true;
  return row.state === 'done' && purpose === 'pickup';
}

/** PUT /api/files/<key>: a small file in one go. R2 itself checks the SHA-256. */
export async function putFile(
  request: Request,
  env: Env,
  device: Device,
  key: string,
  now: number,
): Promise<Response> {
  const size = int(request.headers.get('X-Size') ?? '', 'bad_size');
  if (size > PART_SIZE) throw new ApiError(413, 'use_parts');
  const file = describe({ key, size, type: request.headers.get('Content-Type') }, device);
  const existing = await fileRow(env, key);
  if (alreadyThere(existing, file.purpose)) {
    await request.body?.cancel();
    return json({ state: existing?.state });
  }
  const sha256 = request.headers.get('X-Sha256') ?? '';
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new ApiError(400, 'bad_hash');
  if (key.startsWith('o/') && key !== `o/${sha256}`) throw new ApiError(400, 'bad_hash');
  const body = await request.arrayBuffer();
  if (body.byteLength !== size) throw new ApiError(400, 'bad_size');
  await reserve(env, file, device, now);
  try {
    await env.FILES.put(key, body, { httpMetadata: { contentType: file.type }, sha256 });
  } catch {
    await removeFiles(env, [key]);
    throw new ApiError(400, 'bad_hash');
  }
  await markReady(env, key);
  return json({ state: 'ready' });
}

/** POST /api/uploads: starts (or skips) an upload in parts. */
export async function startUpload(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  const file = describe(await readJson(request), device);
  if (file.size === 0) throw new ApiError(400, 'bad_size');
  const existing = await fileRow(env, file.key);
  if (existing && alreadyThere(existing, file.purpose)) return json({ state: existing.state });
  await reserve(env, file, device, now);
  const upload = await env.FILES.createMultipartUpload(file.key, {
    httpMetadata: { contentType: file.type },
  });
  await env.DB.prepare('UPDATE files SET upload_id = ? WHERE key = ?')
    .bind(upload.uploadId, file.key)
    .run();
  return json({ state: 'uploading', uploadId: upload.uploadId, partSize: PART_SIZE });
}

/** PUT /api/uploads?key&uploadId&part: one part, streamed straight into the bucket. */
export async function putPart(request: Request, env: Env, url: URL): Promise<Response> {
  const key = checkKey(url.searchParams.get('key'));
  const uploadId = str(url.searchParams.get('uploadId'), 'bad_upload', 2000);
  const part = int(url.searchParams.get('part') ?? '', 'bad_part');
  if (part < 1 || part > 10_000 || !request.body) throw new ApiError(400, 'bad_part');
  try {
    const uploaded = await env.FILES.resumeMultipartUpload(key, uploadId).uploadPart(
      part,
      request.body,
    );
    return json({ part: uploaded.partNumber, etag: uploaded.etag });
  } catch {
    // The upload is gone (cleaned up after days, or replaced): the device starts it again.
    throw new ApiError(410, 'upload_gone');
  }
}

/** POST /api/uploads/complete. */
export async function completeUpload(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const key = checkKey(body.key);
  const uploadId = str(body.uploadId, 'bad_upload', 2000);
  const row = await fileRow(env, key);
  if (row?.state === 'ready') return json({ state: 'ready' }); // the first answer got lost
  if (row?.upload_id !== uploadId) throw new ApiError(410, 'upload_gone');
  if (!Array.isArray(body.parts)) throw new ApiError(400, 'bad_part');
  const parts = (body.parts as unknown[]).map((p) => {
    const { part, etag } = (p ?? {}) as Record<string, unknown>;
    return { partNumber: int(part, 'bad_part'), etag: str(etag, 'bad_part') };
  });
  let size: number;
  try {
    size = (await env.FILES.resumeMultipartUpload(key, uploadId).complete(parts)).size;
  } catch {
    // Either the parts are wrong, or it had already been completed and only our note is missing.
    const found = await env.FILES.head(key);
    if (!found) throw new ApiError(410, 'upload_gone');
    size = found.size;
  }
  if (size !== row.size) {
    await removeFiles(env, [key]);
    throw new ApiError(400, 'bad_size');
  }
  await markReady(env, key);
  return json({ state: 'ready' });
}

/** Sends a file, whole or a range of it (videos need ranges). */
export async function serveFile(
  request: Request,
  env: Env,
  key: string,
  cacheable: boolean,
): Promise<Response | null> {
  const isHead = request.method === 'HEAD';
  const object: R2Object | R2ObjectBody | null = isHead
    ? await env.FILES.head(key)
    : await env.FILES.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return null;
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', cacheable ? 'private, max-age=31536000, immutable' : 'no-store');
  // What people save can be anything (an SVG with a script in it): it is only ever a file here.
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (isHead) {
    headers.set('Content-Length', String(object.size));
    return new Response(null, { headers });
  }
  // R2 leaves the body out when the browser already has this version.
  const body = 'body' in object ? (object as R2ObjectBody).body : null;
  if (!body) return new Response(null, { status: 304, headers });
  if (request.headers.has('Range') && object.range) {
    // R2 fills in what it was asked for and leaves the rest undefined (the keys are there).
    const {
      offset: from,
      length: many,
      suffix,
    } = object.range as {
      offset?: number;
      length?: number;
      suffix?: number;
    };
    const offset = suffix === undefined ? (from ?? 0) : Math.max(0, object.size - suffix);
    const length = Math.min(many ?? Infinity, object.size - offset);
    headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('Content-Length', String(length));
    return new Response(body, { status: 206, headers });
  }
  headers.set('Content-Length', String(object.size));
  return new Response(body, { headers });
}

/** GET /_media/<hash>[.ext]: the lighter copy, else the original if it happens to be there. */
export async function serveMedia(request: Request, env: Env, hash: string): Promise<Response> {
  const light = await serveFile(request, env, `l/${hash}`, true);
  const found = light ?? (await serveFile(request, env, `o/${hash}`, false));
  if (!found) throw new ApiError(404, 'not_online');
  return found;
}

/** GET /_thumb/<item>/<size>?v=: that version, else the newest one there is (not kept by the
 * browser, so the right one shows as soon as it arrives). */
export async function serveThumb(
  request: Request,
  env: Env,
  itemId: string,
  size: string,
  version: number,
  onlyExact: boolean,
): Promise<Response> {
  const exact = await serveFile(request, env, checkKey(`t/${itemId}/${version}-${size}`), true);
  if (exact) return exact;
  if (onlyExact) throw new ApiError(404, 'not_online');
  const { results } = await env.DB.prepare(
    "SELECT key FROM files WHERE key >= ?1 AND key < ?2 AND state = 'ready' ORDER BY created_at DESC",
  )
    .bind(`t/${itemId}/`, `t/${itemId}0`)
    .all<{ key: string }>();
  const newest = results.find((r) => r.key.endsWith(`-${size}`));
  const found = newest ? await serveFile(request, env, newest.key, false) : null;
  if (!found) throw new ApiError(404, 'not_online');
  return found;
}

/** POST /api/confirm: the PC says an original is safely in its library (it downloaded the whole
 * file and its SHA-256 matched). Only then is it removed here, and only if the lighter copy is
 * already online, unless the PC says that none can be made. */
export async function confirmOriginal(
  request: Request,
  env: Env,
  device: Device,
): Promise<Response> {
  if (device.kind !== 'pc') throw new ApiError(403, 'pc_only');
  const body = await readJson(request);
  const hash = str(body.hash, 'bad_key', 64);
  const key = checkKey(`o/${hash}`);
  const row = await fileRow(env, key);
  if (!row) throw new ApiError(404, 'not_online');
  if (row.state === 'done') return json({ state: 'done' });
  if (row.state !== 'ready' || row.purpose !== 'pickup') throw new ApiError(409, 'not_a_pickup');
  if (body.noLight !== true && (await fileRow(env, `l/${hash}`))?.state !== 'ready')
    throw new ApiError(409, 'no_light_copy');
  await removeFiles(env, [key], true);
  return json({ state: 'done' });
}

/** POST /api/files/state: where these files are, for up to 200 keys. */
export async function fileStates(request: Request, env: Env): Promise<Response> {
  const { keys } = await readJson(request);
  if (!Array.isArray(keys) || keys.length > 200) throw new ApiError(400, 'bad_key');
  const { results } = await env.DB.prepare(
    'SELECT key, state FROM files WHERE key IN (SELECT value FROM json_each(?))',
  )
    .bind(JSON.stringify(keys.map(checkKey)))
    .all<{ key: string; state: string }>();
  return json({ states: Object.fromEntries(results.map((r) => [r.key, r.state])) });
}

/** GET /api/files?after=: every file, 1000 at a time, for the PC to compare with its library. */
export async function listFiles(env: Env, url: URL): Promise<Response> {
  const { results } = await env.DB.prepare(
    'SELECT key, size, state, created_at FROM files WHERE key > ? ORDER BY key LIMIT 1000',
  )
    .bind(url.searchParams.get('after') ?? '')
    .all();
  return json({ files: results });
}

/** POST /api/files/delete: previews and lighter copies the library no longer needs. An original
 * that has not reached the PC is never deleted here, whoever asks. */
export async function deleteFiles(request: Request, env: Env, device: Device): Promise<Response> {
  if (device.kind !== 'pc') throw new ApiError(403, 'pc_only');
  const { keys } = await readJson(request);
  if (!Array.isArray(keys) || keys.length > 500) throw new ApiError(400, 'bad_key');
  const { results } = await env.DB.prepare(
    `SELECT key FROM files WHERE key IN (SELECT value FROM json_each(?))
       AND NOT (purpose IS 'pickup' AND state <> 'done')`,
  )
    .bind(JSON.stringify(keys.map(checkKey)))
    .all<{ key: string }>();
  await removeFiles(
    env,
    results.map((r) => r.key),
  );
  return json({ deleted: results.length });
}

/** GET /api/storage: what takes the space. */
export async function storage(env: Env): Promise<Response> {
  const [state, kinds, largest] = await Promise.all([
    env.DB.prepare('SELECT used FROM state').first<{ used: number }>(),
    env.DB.prepare(
      `SELECT substr(key, 1, 1) AS kind, COUNT(*) AS count, SUM(size) AS bytes
       FROM files WHERE state <> 'done' GROUP BY 1`,
    ).all(),
    env.DB.prepare(
      `SELECT key, size FROM files WHERE state <> 'done' AND substr(key, 1, 1) IN ('l', 'o')
       ORDER BY size DESC LIMIT 30`,
    ).all(),
  ]);
  return json({
    used: state?.used ?? 0,
    limits: STORAGE,
    kinds: kinds.results,
    largest: largest.results,
  });
}

/** Hourly: "Get original" copies after a day, uploads nobody finished, and the used-space count
 * worked out again from the list. A waiting original is never touched. */
export async function cleanFiles(env: Env, now: number): Promise<void> {
  const { results: expired } = await env.DB.prepare(
    "SELECT key FROM files WHERE purpose = 'request' AND expires_at < ? LIMIT 500",
  )
    .bind(now)
    .all<{ key: string }>();
  await removeFiles(
    env,
    expired.map((r) => r.key),
  );

  const { results: stale } = await env.DB.prepare(
    "SELECT key, upload_id FROM files WHERE state = 'uploading' AND created_at < ? LIMIT 50",
  )
    .bind(now - STALE_UPLOAD)
    .all<{ key: string; upload_id: string | null }>();
  for (const row of stale) if (row.upload_id) await abort(env, row.key, row.upload_id);
  await removeFiles(
    env,
    stale.map((r) => r.key),
  );

  // Pictures for Claude that never became part of something it added.
  const { results: left } = await env.DB.prepare(
    `SELECT key FROM files WHERE device = 'claude' AND created_at < ?
       AND NOT EXISTS (SELECT 1 FROM claude_ops WHERE instr(body, substr(key, 3)) > 0) LIMIT 500`,
  )
    .bind(now - STALE_UPLOAD)
    .all<{ key: string }>();
  await removeFiles(
    env,
    left.map((r) => r.key),
  );

  await env.DB.prepare(
    "UPDATE state SET used = (SELECT COALESCE(SUM(size), 0) FROM files WHERE state <> 'done')",
  ).run();
}
