import { statusOf } from './claude/store';
import { LOG_KEEP, MAX_PUSH_BYTES, STORAGE, type Device, type Env } from './env';
import { checkKey, fileRow, removeFiles, serveFile } from './files';
import { ApiError, int, json, readJson, str } from './http';

interface State {
  epoch: string | null;
  snapshot_key: string | null;
  snapshot_seq: number;
  pruned_to: number;
  used: number;
}

export function readState(env: Env): Promise<State | null> {
  return env.DB.prepare(
    'SELECT epoch, snapshot_key, snapshot_seq, pruned_to, used FROM state',
  ).first<State>();
}

const PAGE_ROWS = 100;
const PAGE_BYTES = 4_000_000;

/** GET /api/sync?epoch&cursor: everything new since `cursor`, and what is waiting for this device.
 * The Worker never looks inside a change: devices merge them (src/sync). */
export async function pull(env: Env, device: Device, url: URL, now: number): Promise<Response> {
  const cursor = int(url.searchParams.get('cursor') ?? '0', 'bad_cursor');
  const epoch = url.searchParams.get('epoch') ?? '';
  const state = await readState(env);
  if (!state?.epoch) throw new ApiError(409, 'no_library');

  const common = {
    epoch: state.epoch,
    snapshotSeq: state.snapshot_seq,
    storage: { used: state.used, ...STORAGE },
  };
  // Another library, or one that was started over (a restored backup): begin from the snapshot.
  if (epoch !== state.epoch) return json({ ...common, status: 'new_library' });
  // Away for longer than the log goes back: the snapshot has it all.
  if (cursor < state.pruned_to) return json({ ...common, status: 'too_old' });

  const { results } = await env.DB.prepare(
    `SELECT seq, CASE WHEN device = ?1 THEN NULL ELSE body END AS body FROM (
       SELECT seq, device, body, SUM(length(body)) OVER (ORDER BY seq) - length(body) AS before
       FROM (SELECT seq, device, body FROM changes WHERE seq > ?2 ORDER BY seq LIMIT ${PAGE_ROWS}))
     WHERE before < ${PAGE_BYTES} ORDER BY seq`,
  )
    .bind(device.id, cursor)
    .all<{ seq: number; body: string | null }>();
  const next = results.at(-1)?.seq ?? cursor;
  const latest =
    results.length === 0
      ? cursor
      : ((await env.DB.prepare('SELECT MAX(seq) AS seq FROM changes').first<{ seq: number }>())
          ?.seq ?? next);
  if (cursor > device.cursor)
    await env.DB.prepare('UPDATE devices SET cursor = ? WHERE id = ?')
      .bind(cursor, device.id)
      .run();

  const [pickups, requests, inbox] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(
      `SELECT substr(key, 3) AS hash, size, type, name FROM files
       WHERE purpose = 'pickup' AND state = 'ready' ORDER BY created_at LIMIT 50`,
    ),
    env.DB.prepare('SELECT hash FROM requests WHERE failed = 0 ORDER BY created_at LIMIT 20'),
    env.DB.prepare('SELECT id, type, created_at FROM inbox ORDER BY created_at LIMIT 20'),
  ]);
  return json({
    ...common,
    status: 'ok',
    cursor: next,
    more: next < latest,
    changes: results.filter((r) => r.body !== null),
    waiting: pickups.results.length,
    pickups: device.kind === 'pc' ? pickups.results : [],
    requests: device.kind === 'pc' ? requests.results.map((r) => r.hash) : [],
    inbox: inbox.results.map((r) => ({ id: r.id, type: r.type, createdAt: r.created_at })),
    claude: await statusOf(env, now),
    now,
  });
}

/** POST /api/push?epoch&cursor: adds one entry to the log. Refused unless the device has read
 * everything before it, so every change is made knowing all the earlier ones. */
export async function push(
  request: Request,
  env: Env,
  device: Device,
  url: URL,
  now: number,
): Promise<Response> {
  const cursor = int(url.searchParams.get('cursor') ?? '', 'bad_cursor');
  const epoch = str(url.searchParams.get('epoch'), 'bad_epoch');
  const body = await request.text();
  if (body.length === 0 || body.length > MAX_PUSH_BYTES) throw new ApiError(413, 'too_large');
  const row = await env.DB.prepare(
    `INSERT INTO changes (epoch, device, body, created_at)
     SELECT ?1, ?2, ?3, ?4 WHERE (SELECT epoch FROM state) = ?1
       AND COALESCE((SELECT MAX(seq) FROM changes WHERE device <> ?2), 0) <= ?5
     RETURNING seq`,
  )
    .bind(epoch, device.id, body, now, cursor)
    .first<{ seq: number }>();
  if (!row) throw new ApiError(409, 'pull_first');
  return json({ seq: row.seq });
}

/** POST /api/snapshot: the PC has uploaded the whole library's data (`key`), true up to `seq`.
 * With a new `epoch` the log starts again from it. */
export async function setSnapshot(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  if (device.kind !== 'pc') throw new ApiError(403, 'pc_only');
  const body = await readJson(request);
  const key = checkKey(body.key);
  const epoch = str(body.epoch, 'bad_epoch', 80);
  const seq = int(body.seq, 'bad_cursor');
  if (!key.startsWith('s/') || (await fileRow(env, key))?.state !== 'ready')
    throw new ApiError(400, 'bad_key');
  const old = await readState(env);
  if (old?.epoch === epoch) {
    await env.DB.prepare('UPDATE state SET snapshot_key = ?, snapshot_seq = ?')
      .bind(key, seq)
      .run();
    await pruneLog(env, now);
  } else {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM changes'),
      env.DB.prepare(
        'UPDATE state SET epoch = ?, snapshot_key = ?, snapshot_seq = 0, pruned_to = 0',
      ).bind(epoch, key),
      env.DB.prepare('UPDATE devices SET cursor = 0'),
    ]);
  }
  if (old?.snapshot_key && old.snapshot_key !== key) await removeFiles(env, [old.snapshot_key]);
  return json({ epoch });
}

export async function getSnapshot(request: Request, env: Env): Promise<Response> {
  const state = await readState(env);
  if (!state?.snapshot_key || !state.epoch) throw new ApiError(409, 'no_library');
  const response = await serveFile(request, env, state.snapshot_key, false);
  if (!response) throw new ApiError(409, 'no_library');
  response.headers.set('X-Epoch', state.epoch);
  response.headers.set('X-Seq', String(state.snapshot_seq));
  return response;
}

/** Forgets log entries that the snapshot already holds and that are older than a month. */
export async function pruneLog(env: Env, now: number): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT MAX(seq) AS seq FROM changes
     WHERE created_at < ? AND seq <= (SELECT snapshot_seq FROM state)`,
  )
    .bind(now - LOG_KEEP)
    .first<{ seq: number | null }>();
  if (!row?.seq) return;
  await env.DB.batch([
    env.DB.prepare('UPDATE state SET pruned_to = ?').bind(row.seq),
    env.DB.prepare('DELETE FROM changes WHERE seq <= ?').bind(row.seq),
  ]);
}

/** POST /api/requests { hash }: a phone wants the full original. `failed` is the PC's answer when
 * it no longer has it. */
export async function requestOriginal(
  request: Request,
  env: Env,
  device: Device,
  now: number,
): Promise<Response> {
  const body = await readJson(request);
  const hash = str(body.hash, 'bad_key', 64);
  const key = checkKey(`o/${hash}`);
  if (device.kind === 'pc' && body.failed === true) {
    await env.DB.prepare('UPDATE requests SET failed = 1 WHERE hash = ?').bind(hash).run();
    return json({ state: 'failed' });
  }
  if ((await fileRow(env, key))?.state === 'ready') return json({ state: 'ready' });
  const existing = await env.DB.prepare('SELECT failed FROM requests WHERE hash = ?')
    .bind(hash)
    .first<{ failed: number }>();
  if (existing?.failed && body.again !== true) return json({ state: 'failed' });
  await env.DB.prepare(
    `INSERT INTO requests (hash, device, created_at) VALUES (?, ?, ?)
     ON CONFLICT (hash) DO UPDATE SET failed = 0`,
  )
    .bind(hash, device.id, now)
    .run();
  return json({ state: 'waiting' });
}
