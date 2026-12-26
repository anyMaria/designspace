import {
  DAY,
  MAX_PAIR_FAILURES,
  PAIR_CODE_TTL,
  type Device,
  type DeviceKind,
  type Env,
} from './env';
import { ApiError } from './http';

const COOKIE = 'ds_device';
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60; // the longest browsers allow
const SEEN_EVERY = 5 * 60_000;
// No 0/O, 1/I/L: the code is read from one screen and typed on another.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function randomToken(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
}

export function randomCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    // Rejects the tail so every character is equally likely.
    if (byte < Math.floor(256 / CODE_ALPHABET.length) * CODE_ALPHABET.length)
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function deviceCookie(token: string, secure: boolean): string {
  const maxAge = token ? COOKIE_MAX_AGE : 0;
  return `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

function cookieToken(request: Request): string | null {
  const match = /(?:^|;\s*)ds_device=([0-9a-f]{64})/.exec(request.headers.get('Cookie') ?? '');
  return match ? match[1] : null;
}

export interface Auth {
  device: Device;
  /** Set when the request came with the web app's cookie. */
  cookie: string | null;
}

/** Finds the device behind a request. The web app uses a cookie that scripts can't read; the
 * Windows app and the Apple Shortcut send `Authorization: Bearer`. */
export async function authenticate(request: Request, env: Env): Promise<Auth> {
  const bearer = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  const cookie = bearer ? null : cookieToken(request);
  const token = bearer ?? cookie;
  if (!token) throw new ApiError(401, 'not_paired');

  // A page on another site must not be able to use the cookie to change anything.
  if (cookie && request.method !== 'GET' && request.method !== 'HEAD') {
    if (request.headers.get('Origin') !== new URL(request.url).origin)
      throw new ApiError(403, 'wrong_origin');
  }

  return { device: await deviceWith(env, token), cookie };
}

export async function deviceWith(env: Env, token: string): Promise<Device> {
  const device = await env.DB.prepare(
    `SELECT id, num, name, kind, last_seen_at, cursor FROM devices
     WHERE token_hash = ? AND revoked_at IS NULL`,
  )
    .bind(await sha256(token))
    .first<Device>();
  if (!device) throw new ApiError(401, 'not_paired');
  return device;
}

/** Notes that a device was here, at most every few minutes (each write counts towards the daily
 * free limit). Returns whether it wrote, which is also when the cookie is renewed. */
export async function touch(env: Env, device: Device, now: number): Promise<boolean> {
  if (now - device.last_seen_at < SEEN_EVERY) return false;
  await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?')
    .bind(now, device.id)
    .run();
  return true;
}

export interface NewDevice {
  id: string;
  num: number;
  token: string;
}

export async function addDevice(
  env: Env,
  name: string,
  kind: DeviceKind,
  now: number,
): Promise<NewDevice> {
  const id = crypto.randomUUID();
  const token = randomToken();
  const row = await env.DB.prepare(
    `INSERT INTO devices (id, num, name, kind, token_hash, created_at, last_seen_at)
     VALUES (?, (SELECT COALESCE(MAX(num), 0) + 1 FROM devices), ?, ?, ?, ?, ?) RETURNING num`,
  )
    .bind(id, name, kind, await sha256(token), now, now)
    .first<{ num: number }>();
  if (!row || row.num > 999) throw new ApiError(500, 'too_many_devices');
  return { id, num: row.num, token };
}

/** Compares digests, so the time taken says nothing about the key. */
export async function checkSetupKey(env: Env, key: string): Promise<void> {
  if (!env.SETUP_KEY || env.SETUP_KEY.trim().length < 20) throw new ApiError(503, 'no_setup_key');
  const [a, b] = await Promise.all([sha256(env.SETUP_KEY.trim()), sha256(key.trim())]);
  if (a !== b) throw new ApiError(403, 'wrong_setup_key');
}

export async function createPairCode(
  env: Env,
  now: number,
): Promise<{ code: string; expiresAt: number }> {
  const code = randomCode();
  const expiresAt = now + PAIR_CODE_TTL;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM pair_codes'), // one code at a time
    env.DB.prepare('INSERT INTO pair_codes (code_hash, expires_at) VALUES (?, ?)').bind(
      await sha256(code),
      expiresAt,
    ),
    env.DB.prepare('UPDATE state SET pair_failures = 0, pair_window = ?').bind(now),
  ]);
  return { code, expiresAt };
}

/** Uses up a code. Too many wrong guesses cancel the code that is showing. */
export async function redeemPairCode(env: Env, code: string, now: number): Promise<void> {
  const used = await env.DB.prepare(
    'DELETE FROM pair_codes WHERE code_hash = ? AND expires_at > ? RETURNING code_hash',
  )
    .bind(await sha256(normalizeCode(code)), now)
    .first();
  if (used) return;
  const row = await env.DB.prepare(
    `UPDATE state SET pair_failures = CASE WHEN pair_window < ?1 THEN 1 ELSE pair_failures + 1 END,
       pair_window = CASE WHEN pair_window < ?1 THEN ?2 ELSE pair_window END
     RETURNING pair_failures`,
  )
    .bind(now - DAY, now)
    .first<{ pair_failures: number }>();
  if ((row?.pair_failures ?? 0) >= MAX_PAIR_FAILURES)
    await env.DB.prepare('DELETE FROM pair_codes').run();
  throw new ApiError(403, 'wrong_code');
}
