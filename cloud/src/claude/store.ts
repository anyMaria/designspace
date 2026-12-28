import type { ClaudeOp, ClaudeStatus, SharedPlace } from '../../../src/sync/claudeTypes';
import { CLAIM_TTL, type Device, type Env } from '../env';
import { removeFiles, serveFile } from '../files';
import { ApiError, json, readJson, str } from '../http';
import { createClaudeCode, isConnected } from './auth';

/** What is shared with Claude, and what Claude did that no device has taken yet. The devices put
 * the first here and take the second away; Claude never gets to the library itself. */

/** A database row may have 2 MB. */
const MAX_PLACE = 1_500_000;
const MAX_PLACES = 100;
const MAX_WAITING = 200;
const TAKE = 20;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const UUID = /^[0-9a-f-]{36}$/;

export async function statusOf(env: Env, now: number): Promise<ClaudeStatus> {
  const connected = await isConnected(env, now);
  const [ops, places] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare('SELECT COUNT(*) AS n FROM claude_ops'),
    env.DB.prepare('SELECT id, hash FROM claude_places'),
  ]);
  return {
    connected,
    waiting: Number(ops.results[0].n),
    places: Object.fromEntries(places.results.map((r) => [String(r.id), String(r.hash)])),
  };
}

export async function placeOf(env: Env, id: string): Promise<SharedPlace | null> {
  const row = await env.DB.prepare('SELECT body FROM claude_places WHERE id = ?')
    .bind(id)
    .first<{ body: string }>();
  return row ? (JSON.parse(row.body) as SharedPlace) : null;
}

export async function allPlaces(env: Env): Promise<SharedPlace[]> {
  const { results } = await env.DB.prepare('SELECT body FROM claude_places ORDER BY name').all<{
    body: string;
  }>();
  return results.map((r) => JSON.parse(r.body) as SharedPlace);
}

/** Notes what Claude did, and shows it in the shared copy at once: a device may take a while. The
 * hash is emptied, so the next device puts the real thing there. */
export async function addOp(
  env: Env,
  op: ClaudeOp,
  after: SharedPlace[],
  now: number,
): Promise<void> {
  const row = await env.DB.prepare(
    `INSERT INTO claude_ops (id, body, created_at) SELECT ?1, ?2, ?3
     WHERE (SELECT COUNT(*) FROM claude_ops) < ${MAX_WAITING} RETURNING seq`,
  )
    .bind(crypto.randomUUID(), JSON.stringify(op), now)
    .first();
  if (!row) throw new ApiError(429, 'too_many_waiting');
  const updates = after
    .map((place) => ({ id: place.id, body: JSON.stringify(place) }))
    .filter(({ body }) => body.length <= MAX_PLACE)
    .map(({ id, body }) =>
      env.DB.prepare("UPDATE claude_places SET body = ?, hash = '' WHERE id = ?").bind(body, id),
    );
  if (updates.length > 0) await env.DB.batch(updates);
}

// -------------------------------------------------------------------------- For the devices

/** PUT /api/claude/places/<id> { hash, place }: how a shared notebook or board looks now. */
async function putPlace(request: Request, env: Env, id: string, now: number): Promise<Response> {
  const body = await readJson(request);
  const hash = str(body.hash, 'bad_hash', 80);
  const place = body.place as SharedPlace | undefined;
  if (place?.id !== id || !['notebook', 'board'].includes(place.kind))
    throw new ApiError(400, 'bad_place');
  const text = JSON.stringify(place);
  if (text.length > MAX_PLACE) throw new ApiError(413, 'too_large');
  // Not connected: it stays at home. Something of Claude's is on its way: that has to come first.
  if (!(await isConnected(env, now))) throw new ApiError(409, 'not_connected');
  const row = await env.DB.prepare(
    `INSERT INTO claude_places (id, kind, name, body, hash) SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM claude_ops)
       AND (EXISTS (SELECT 1 FROM claude_places WHERE id = ?1)
         OR (SELECT COUNT(*) FROM claude_places) < ${MAX_PLACES})
     ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, name = excluded.name,
       body = excluded.body, hash = excluded.hash
     RETURNING id`,
  )
    .bind(id, place.kind, str(place.name || ' ', 'bad_place'), text, hash)
    .first();
  if (!row) throw new ApiError(409, 'claude_waiting');
  return json({ ok: true });
}

/** POST /api/claude/claim: everything Claude did, in order, for one device at a time. An app from
 * before v0.28.0 doesn't say `links`, and would turn links to items into plain words: it gets only
 * what comes before the first of those. */
async function claim(env: Env, device: Device, now: number, links: boolean): Promise<Response> {
  const { results } = await env.DB.prepare(
    `UPDATE claude_ops SET claimed_by = ?1, claimed_at = ?2
     WHERE seq IN (
         SELECT seq FROM claude_ops
          WHERE ?4 OR NOT EXISTS (SELECT 1 FROM claude_ops l
            WHERE l.seq <= claude_ops.seq AND json_extract(l.body, '$.linked') IS NOT NULL)
          ORDER BY seq LIMIT ${TAKE})
       AND NOT EXISTS (SELECT 1 FROM claude_ops WHERE claimed_by <> ?1 AND claimed_at > ?3)
     RETURNING seq, id, body`,
  )
    .bind(device.id, now, now - CLAIM_TTL, links ? 1 : 0)
    .all<{ seq: number; id: string; body: string }>();
  results.sort((a, b) => a.seq - b.seq);
  return json({ ops: results.map((r) => ({ id: r.id, op: JSON.parse(r.body) as ClaudeOp })) });
}

function filesOf(op: ClaudeOp): string[] {
  const pictures =
    op.type === 'things'
      ? op.things.flatMap((t) => (t.kind === 'picture' ? [t.picture] : []))
      : op.type === 'tags'
        ? []
        : op.pictures;
  return pictures.map((p) => `i/${p.file}`);
}

/** DELETE /api/claude/ops/<id>: it is in the library now. */
async function finish(env: Env, device: Device, id: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT body FROM claude_ops WHERE id = ? AND claimed_by = ?')
    .bind(id, device.id)
    .first<{ body: string }>();
  if (!row) return json({ ok: true });
  await removeFiles(env, filesOf(JSON.parse(row.body) as ClaudeOp));
  await env.DB.prepare('DELETE FROM claude_ops WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

/** DELETE /api/claude: Claude is out, and the shared copies are gone. What it did before stays on
 * its way to the library. */
async function disconnect(env: Env): Promise<Response> {
  await env.DB.batch(
    ['claude_tokens', 'claude_codes', 'claude_places'].map((t) =>
      env.DB.prepare(`DELETE FROM ${t}`),
    ),
  );
  return json({ ok: true });
}

/** What the app asks, under `/api/claude`. Null when it isn't one of these. */
export async function claudeForDevices(
  request: Request,
  env: Env,
  device: Device,
  path: string,
  now: number,
): Promise<Response | null> {
  const on = `${request.method} ${path}`;
  if (on === 'GET /api/claude') return json(await statusOf(env, now));
  if (on === 'DELETE /api/claude') return disconnect(env);
  if (on === 'POST /api/claude/code') return json(await createClaudeCode(env, now));
  if (on === 'POST /api/claude/claim')
    return claim(env, device, now, new URL(request.url).searchParams.has('links'));
  const [, what, id] = /^\/api\/claude\/(places|ops|files)\/([^/]+)$/.exec(path) ?? [];
  if (what === 'places' && ULID.test(id)) {
    if (request.method === 'PUT') return putPlace(request, env, id, now);
    if (request.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM claude_places WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }
  if (what === 'ops' && UUID.test(id) && request.method === 'DELETE')
    return finish(env, device, id);
  if (what === 'files' && UUID.test(id) && request.method === 'GET') {
    const found = await serveFile(request, env, `i/${id}`, false);
    if (!found) throw new ApiError(404, 'not_online');
    return found;
  }
  return null;
}
