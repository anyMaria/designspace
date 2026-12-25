import { randomCode, randomToken, normalizeCode, sha256 } from '../auth';
import { DAY, HOUR, MINUTE, PAIR_CODE_TTL, type Env } from '../env';
import { ApiError, json, readJson } from '../http';
import { page } from './page';

/** How Claude signs in (docs/CLAUDE_PLAN.md): OAuth, as Claude's connectors ask for it. The owner
 * types a code from the app instead of a password, so there is still no account. */

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
/** Claude Code listens on the owner's own computer, on a port that changes. */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback$/;
const CLIENT_ID = 'claude';
const GRANT_TTL = 5 * MINUTE;
const ACCESS_TTL = HOUR;
const REFRESH_TTL = 90 * DAY;
/** An answer can get lost on the way: the token before stays good for a moment. */
const OVERLAP = 5 * MINUTE;
const MAX_WRONG = 10;

export const PATHS = {
  mcp: '/mcp',
  register: '/api/claude/register',
  authorize: '/api/claude/authorize',
  token: '/api/claude/token',
  resource: '/.well-known/oauth-protected-resource',
  server: '/.well-known/oauth-authorization-server',
} as const;

const allowed = (redirect: string): boolean => redirect === CLAUDE || LOOPBACK.test(redirect);

export function resourceMetadata(url: URL): Response {
  return json({
    resource: `${url.origin}${PATHS.mcp}`,
    authorization_servers: [url.origin],
    bearer_methods_supported: ['header'],
    resource_name: 'Designspace',
  });
}

export function serverMetadata(url: URL): Response {
  return json({
    issuer: url.origin,
    authorization_endpoint: `${url.origin}${PATHS.authorize}`,
    token_endpoint: `${url.origin}${PATHS.token}`,
    registration_endpoint: `${url.origin}${PATHS.register}`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
  });
}

/** There is only one kind of client, so nothing has to be remembered about it. */
export async function register(request: Request): Promise<Response> {
  const body = await readJson(request);
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (uris.length === 0 || !uris.every((u) => typeof u === 'string' && allowed(u)))
    return json({ error: 'invalid_redirect_uri' }, { status: 400 });
  return json(
    {
      client_id: CLIENT_ID,
      redirect_uris: uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    { status: 201 },
  );
}

/** The app shows this code; it is typed on the page that Claude opens. */
export async function createClaudeCode(
  env: Env,
  now: number,
): Promise<{ code: string; expiresAt: number }> {
  const code = randomCode();
  const expiresAt = now + PAIR_CODE_TTL;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM claude_codes'), // one code at a time
    env.DB.prepare('INSERT INTO claude_codes (code_hash, expires_at) VALUES (?, ?)').bind(
      await sha256(code),
      expiresAt,
    ),
  ]);
  return { code, expiresAt };
}

async function redeemCode(env: Env, code: string, now: number): Promise<boolean> {
  const used = await env.DB.prepare(
    'DELETE FROM claude_codes WHERE code_hash = ? AND expires_at > ? RETURNING code_hash',
  )
    .bind(await sha256(normalizeCode(code)), now)
    .first();
  if (used) return true;
  // Too many wrong guesses cancel the code that is showing.
  await env.DB.batch([
    env.DB.prepare('UPDATE claude_codes SET wrong = wrong + 1'),
    env.DB.prepare('DELETE FROM claude_codes WHERE wrong >= ?').bind(MAX_WRONG),
  ]);
  return false;
}

/** GET shows the page that asks for the code; POST is its button. */
export async function authorize(
  request: Request,
  env: Env,
  url: URL,
  now: number,
): Promise<Response> {
  const redirect = url.searchParams.get('redirect_uri') ?? '';
  const challenge = url.searchParams.get('code_challenge') ?? '';
  const good =
    allowed(redirect) &&
    url.searchParams.get('response_type') === 'code' &&
    url.searchParams.get('code_challenge_method') === 'S256' &&
    /^[\w-]{43}$/.test(challenge);
  // Never send anyone to an address that isn't Claude's.
  if (!good) return page({ step: 'bad' }, 400);
  const host = new URL(redirect).host;
  if (request.method === 'GET') return page({ step: 'ask', host });

  if (request.headers.get('Origin') !== url.origin) throw new ApiError(403, 'wrong_origin');
  const typed = new URLSearchParams(await request.text()).get('code') ?? '';
  if (typed.length > 40 || !(await redeemCode(env, typed, now)))
    return page({ step: 'ask', host, wrong: true }, 403);

  const grant = randomToken();
  await env.DB.prepare(
    `INSERT INTO claude_tokens (hash, kind, challenge, redirect, created_at, expires_at)
     VALUES (?, 'grant', ?, ?, ?, ?)`,
  )
    .bind(await sha256(grant), challenge, redirect, now, now + GRANT_TTL)
    .run();
  const back = new URL(redirect);
  back.searchParams.set('code', grant);
  const state = url.searchParams.get('state');
  if (state !== null) back.searchParams.set('state', state);
  return new Response(null, {
    status: 303,
    headers: { Location: back.toString(), 'Cache-Control': 'no-store' },
  });
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const refuse = (error: string): Response => json({ error }, { status: 400 });

export async function token(request: Request, env: Env, now: number): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const type = form.get('grant_type');
  if (type === 'authorization_code') {
    const row = await env.DB.prepare(
      `DELETE FROM claude_tokens WHERE hash = ? AND kind = 'grant' AND expires_at > ?
       RETURNING challenge, redirect`,
    )
      .bind(await sha256(form.get('code') ?? ''), now)
      .first<{ challenge: string; redirect: string }>();
    const verifier = form.get('code_verifier') ?? '';
    if (!row || row.redirect !== form.get('redirect_uri')) return refuse('invalid_grant');
    if ((await challengeOf(verifier)) !== row.challenge) return refuse('invalid_grant');
    return issue(env, now);
  }
  if (type === 'refresh_token') {
    const row = await env.DB.prepare(
      `UPDATE claude_tokens SET expires_at = MIN(expires_at, ?1)
       WHERE hash = ?2 AND kind = 'refresh' AND expires_at > ?3 RETURNING hash`,
    )
      .bind(now + OVERLAP, await sha256(form.get('refresh_token') ?? ''), now)
      .first();
    return row ? issue(env, now) : refuse('invalid_grant');
  }
  return refuse('unsupported_grant_type');
}

async function issue(env: Env, now: number): Promise<Response> {
  const access = randomToken();
  const refresh = randomToken();
  const insert = async (value: string, kind: string, ttl: number) =>
    env.DB.prepare(
      'INSERT INTO claude_tokens (hash, kind, created_at, expires_at) VALUES (?, ?, ?, ?)',
    ).bind(await sha256(value), kind, now, now + ttl);
  await env.DB.batch([
    await insert(access, 'access', ACCESS_TTL),
    await insert(refresh, 'refresh', REFRESH_TTL),
  ]);
  return json({
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL / 1000,
    refresh_token: refresh,
  });
}

/** Whether a request to `/mcp` comes from a Claude that the owner let in. */
export async function isClaude(request: Request, env: Env, now: number): Promise<boolean> {
  const bearer = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!bearer) return false;
  const row = await env.DB.prepare(
    "SELECT hash FROM claude_tokens WHERE hash = ? AND kind = 'access' AND expires_at > ?",
  )
    .bind(await sha256(bearer), now)
    .first();
  return row !== null;
}

/** The answer that makes Claude ask the owner to sign in. */
export function signInFirst(url: URL): Response {
  return json(
    { error: 'unauthorized' },
    {
      status: 401,
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${url.origin}${PATHS.resource}${PATHS.mcp}"`,
      },
    },
  );
}

/** Someone who can ask for new tokens: connected. */
export async function isConnected(env: Env, now: number): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT 1 AS yes FROM claude_tokens WHERE kind = 'refresh' AND expires_at > ? LIMIT 1",
  )
    .bind(now)
    .first();
  return row !== null;
}
