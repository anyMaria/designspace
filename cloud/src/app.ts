import {
  addDevice,
  authenticate,
  checkSetupKey,
  createPairCode,
  deviceCookie,
  deviceWith,
  redeemPairCode,
  touch,
} from './auth';
import { authorize, PATHS, register, resourceMetadata, serverMetadata, token } from './claude/auth';
import { mcp } from './claude/mcp';
import { claudeForDevices } from './claude/store';
import type { Device, Env } from './env';
import {
  cleanFiles,
  completeUpload,
  confirmOriginal,
  deleteFiles,
  fileStates,
  listFiles,
  putFile,
  putPart,
  serveFile,
  serveMedia,
  serveThumb,
  startUpload,
  storage,
} from './files';
import { ApiError, int, json, optStr, readJson, str } from './http';
import { addLink, addToInbox, claimInbox, finishInbox, inboxFile } from './inbox';
import { getSnapshot, pruneLog, pull, push, requestOriginal, setSnapshot } from './sync';

const UUID = /^[0-9a-f-]{36}$/;

/** POST /api/setup { key, name }: the Windows app claims this Worker with the setup key. There is
 * one PC at a time: connecting again (a new computer) signs the old one out. */
async function setup(request: Request, env: Env, now: number): Promise<Response> {
  const body = await readJson(request);
  await checkSetupKey(env, str(body.key, 'wrong_setup_key'));
  await env.DB.prepare("UPDATE devices SET revoked_at = ? WHERE kind = 'pc' AND revoked_at IS NULL")
    .bind(now)
    .run();
  const device = await addDevice(env, optStr(body.name, 60) ?? 'PC', 'pc', now);
  return json(device);
}

/** POST /api/pair { code, name, kind }: a phone or tablet joins with the code the PC shows. */
async function pair(request: Request, env: Env, url: URL, now: number): Promise<Response> {
  if (request.headers.get('Origin') !== url.origin) throw new ApiError(403, 'wrong_origin');
  const body = await readJson(request);
  await redeemPairCode(env, str(body.code, 'wrong_code', 40), now);
  const kind = body.kind === 'tablet' ? 'tablet' : 'phone';
  const device = await addDevice(env, optStr(body.name, 60) ?? 'Phone', kind, now);
  return json(
    { id: device.id, num: device.num },
    { headers: { 'Set-Cookie': deviceCookie(device.token, url.protocol === 'https:') } },
  );
}

async function devices(env: Env, me: Device): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT id, name, kind, created_at, last_seen_at FROM devices
     WHERE revoked_at IS NULL ORDER BY created_at`,
  ).all();
  return json({ me: me.id, devices: results });
}

/** The PC can sign out any device; a phone only itself and the Shortcuts. */
async function revoke(env: Env, me: Device, id: string, now: number): Promise<Response> {
  const row = await env.DB.prepare('SELECT kind FROM devices WHERE id = ?')
    .bind(id)
    .first<{ kind: string }>();
  if (!row) return json({ ok: true });
  if (me.kind !== 'pc' && me.id !== id && row.kind !== 'shortcut')
    throw new ApiError(403, 'pc_only');
  await env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').bind(now, id).run();
  return json({ ok: true });
}

/** POST /api/wipe: empties Cloudflare, a thousand files at a time. Refuses while an original has
 * not reached the PC. */
async function wipe(env: Env, me: Device, now: number): Promise<Response> {
  if (me.kind !== 'pc') throw new ApiError(403, 'pc_only');
  const waiting = await env.DB.prepare(
    "SELECT 1 FROM files WHERE (purpose = 'pickup' AND state = 'ready') OR key LIKE 'i/%' LIMIT 1",
  ).first();
  if (waiting) throw new ApiError(409, 'originals_waiting');
  const list = await env.FILES.list({ limit: 1000 });
  if (list.objects.length > 0) await env.FILES.delete(list.objects.map((o) => o.key));
  if (list.truncated) return json({ more: true });
  await env.DB.batch([
    env.DB.prepare('DELETE FROM files'),
    env.DB.prepare('DELETE FROM changes'),
    env.DB.prepare('DELETE FROM requests'),
    env.DB.prepare('DELETE FROM inbox'),
    env.DB.prepare('DELETE FROM pair_codes'),
    ...['claude_codes', 'claude_tokens', 'claude_places', 'claude_ops'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
    env.DB.prepare('UPDATE devices SET revoked_at = ? WHERE revoked_at IS NULL').bind(now),
    env.DB.prepare(
      `UPDATE state SET epoch = NULL, snapshot_key = NULL, snapshot_seq = 0, pruned_to = 0, used = 0`,
    ),
  ]);
  return json({ more: false });
}

async function route(request: Request, env: Env, url: URL, now: number): Promise<Response> {
  const { method } = request;
  const path = url.pathname;
  const on = `${method} ${path}`;

  if (on === 'GET /api/hello')
    return json({ app: 'designspace', hasSetupKey: (env.SETUP_KEY ?? '').trim().length >= 20 });
  if (on === 'POST /api/setup') return setup(request, env, now);
  if (on === 'POST /api/pair') return pair(request, env, url, now);

  // Claude, once the owner has let it in (docs/CLAUDE_PLAN.md).
  if (path === PATHS.mcp) return mcp(request, env, url, now);
  if (method === 'GET' && [PATHS.resource, `${PATHS.resource}${PATHS.mcp}`].includes(path))
    return resourceMetadata(url);
  if (on === `GET ${PATHS.server}`) return serverMetadata(url);
  if (on === `POST ${PATHS.register}`) return register(request);
  if (on === `POST ${PATHS.token}`) return token(request, env, now);
  if (path === PATHS.authorize && (method === 'GET' || method === 'POST'))
    return authorize(request, env, url, now);

  if (path.startsWith('/.well-known/')) throw new ApiError(404, 'not_found');

  // The Shortcut's address, with its key in it: nothing but the address has to be filled in there.
  const send = /^\/api\/send\/([0-9a-f]{64})$/.exec(path);
  if (send && (method === 'GET' || method === 'POST')) {
    const sender = await deviceWith(env, send[1]);
    if (sender.kind !== 'shortcut') throw new ApiError(403, 'shortcut_only');
    await touch(env, sender, now);
    return addLink(request, env, sender, now);
  }

  const { device, cookie } = await authenticate(request, env);
  if (on === 'POST /api/inbox') {
    await touch(env, device, now);
    return addToInbox(request, env, device, now);
  }
  // The Shortcut's key sits in the Shortcuts app in plain sight: it can add things, nothing else.
  if (device.kind === 'shortcut') throw new ApiError(403, 'shortcut_only_adds');

  const readOnly = method === 'GET' || method === 'HEAD';
  if (readOnly) {
    const media = /^\/_media\/([0-9a-f]{64})(?:\.\w{1,8})?$/.exec(path);
    if (media) return serveMedia(request, env, media[1]);
    const thumb = /^\/_thumb\/([0-9A-Z]{26})\/(t128|t512|trow)$/.exec(path);
    if (thumb)
      return serveThumb(
        request,
        env,
        thumb[1],
        thumb[2],
        int(url.searchParams.get('v') ?? '0', 'bad_key'),
        url.searchParams.has('exact'),
      );
  }

  switch (on) {
    case 'GET /api/sync': {
      const seen = await touch(env, device, now);
      const response = await pull(env, device, url, now);
      if (seen && cookie)
        response.headers.set('Set-Cookie', deviceCookie(cookie, url.protocol === 'https:'));
      return response;
    }
    case 'POST /api/push':
      return push(request, env, device, url, now);
    case 'POST /api/snapshot':
      return setSnapshot(request, env, device, now);
    case 'GET /api/snapshot':
      return getSnapshot(request, env);
    case 'GET /api/files':
      return listFiles(env, url);
    case 'POST /api/files/state':
      return fileStates(request, env);
    case 'POST /api/files/delete':
      return deleteFiles(request, env, device);
    case 'POST /api/uploads':
      return startUpload(request, env, device, now);
    case 'PUT /api/uploads':
      return putPart(request, env, url);
    case 'POST /api/uploads/complete':
      return completeUpload(request, env);
    case 'POST /api/confirm':
      return confirmOriginal(request, env, device);
    case 'POST /api/requests':
      return requestOriginal(request, env, device, now);
    case 'GET /api/storage':
      return storage(env);
    case 'GET /api/devices':
      return devices(env, device);
    case 'POST /api/pair-code':
      if (device.kind !== 'pc') throw new ApiError(403, 'pc_only');
      return json(await createPairCode(env, now));
    case 'POST /api/shortcut': {
      const added = await addDevice(env, 'Send to Designspace', 'shortcut', now);
      return json({ id: added.id, token: added.token });
    }
    case 'POST /api/wipe':
      return wipe(env, device, now);
  }

  if (path === '/api/claude' || path.startsWith('/api/claude/')) {
    const answer = await claudeForDevices(request, env, device, path, now);
    if (answer) return answer;
  }
  const file = /^\/api\/files\/([^?]+)$/.exec(path);
  if (file && method === 'PUT') return putFile(request, env, device, file[1], now);
  const original = /^\/api\/originals\/([0-9a-f]{64})$/.exec(path);
  if (original && readOnly) {
    const found = await serveFile(request, env, `o/${original[1]}`, false);
    if (!found) throw new ApiError(404, 'not_online');
    return found;
  }
  const inbox = /^\/api\/inbox\/([^/]+)(\/claim|\/file)?$/.exec(path);
  if (inbox && UUID.test(inbox[1])) {
    if (method === 'POST' && inbox[2] === '/claim') return claimInbox(env, device, inbox[1], now);
    if (method === 'GET' && inbox[2] === '/file') return inboxFile(request, env, inbox[1]);
    if (method === 'DELETE' && !inbox[2]) return finishInbox(env, device, inbox[1]);
  }
  const one = /^\/api\/devices\/([^/]+)$/.exec(path);
  if (one && UUID.test(one[1]) && method === 'DELETE') return revoke(env, device, one[1], now);
  throw new ApiError(404, 'not_found');
}

export async function handle(request: Request, env: Env): Promise<Response> {
  try {
    return await route(request, env, new URL(request.url), Date.now());
  } catch (err) {
    if (err instanceof ApiError) return json({ error: err.code }, { status: err.status });
    // No details for the caller, and nothing personal in the log.
    console.error('Unexpected error', err instanceof Error ? err.message : 'unknown');
    return json({ error: 'server_error' }, { status: 500 });
  }
}

/** Every hour: what has run out. */
export async function cleanUp(env: Env, now: number): Promise<void> {
  await cleanFiles(env, now);
  await pruneLog(env, now);
  await env.DB.batch(
    ['pair_codes', 'claude_codes', 'claude_tokens'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t} WHERE expires_at < ?`).bind(now),
    ),
  );
}
