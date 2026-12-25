import { getPlatformProxy } from 'wrangler';
import type { SyncRequest, SyncResponse } from '../../src/platform/types';
import { handle } from '../src/app';
import { Database } from '../src/database';
import type { Env } from '../src/env';
import { SCHEMA } from '../src/schema';

/** The real Worker code against Cloudflare's local R2 and SQLite (no network, nothing deployed).
 * Durable Objects can't be reached from here, so D1, the same SQLite, plays the database;
 * tests/e2e/sync.spec.ts runs the real one. */

export const ORIGIN = 'https://sync.test';
export const SETUP_KEY = 'a-setup-key-that-is-long-enough';

export interface LocalWorker {
  env: Env;
  dispose(): Promise<void>;
  reset(): Promise<void>;
  fetch(path: string, init: RequestInit): Promise<Response>;
}

/** On Cloudflare a request's body has a known length, which R2 needs to stream it. A Node stream
 * has none, so the tests hand R2 the bytes (tests/e2e/sync.spec.ts runs the real thing). */
function bufferStreams(files: R2Bucket): R2Bucket {
  const bytes = async (body: unknown) =>
    body instanceof ReadableStream ? new Response(body as BodyInit).arrayBuffer() : body;
  return new Proxy(files, {
    get(target, prop: keyof R2Bucket) {
      if (prop === 'put')
        return async (key: string, body: unknown, options: R2PutOptions) =>
          target.put(key, (await bytes(body)) as ArrayBuffer, options);
      if (prop === 'resumeMultipartUpload')
        return (key: string, id: string) => {
          const upload = target.resumeMultipartUpload(key, id);
          return {
            abort: () => upload.abort(),
            complete: (parts: R2UploadedPart[]) => upload.complete(parts),
            uploadPart: async (n: number, body: unknown) =>
              upload.uploadPart(n, (await bytes(body)) as ArrayBuffer),
          };
        };
      return (target[prop] as (...args: unknown[]) => unknown).bind(target);
    },
  });
}

export async function startLocalWorker(): Promise<LocalWorker> {
  const proxy = await getPlatformProxy<Omit<Env, 'DB'> & { DB: D1Database }>({
    configPath: 'cloud/tests/wrangler.test.jsonc',
    persist: false,
  });
  const d1 = proxy.env.DB;
  const db = new Database(async (calls) =>
    (await d1.batch(calls.map(({ sql, params }) => d1.prepare(sql).bind(...params)))).map(
      (r) => r.results,
    ),
  );
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  const env: Env = {
    DB: db,
    FILES: bufferStreams(proxy.env.FILES),
    ASSETS: proxy.env.ASSETS,
    SETUP_KEY,
  };
  const call = (path: string, init: RequestInit): Promise<Response> =>
    handle(
      new Request(`${ORIGIN}${path}`, init) as unknown as Parameters<typeof handle>[0],
      env,
    ) as unknown as Promise<Response>;
  return {
    env,
    fetch: call,
    dispose: () => proxy.dispose(),
    async reset() {
      const list = await env.FILES.list();
      if (list.objects.length > 0) await env.FILES.delete(list.objects.map((o) => o.key));
      await env.DB.batch(
        [
          'files',
          'changes',
          'requests',
          'inbox',
          'devices',
          'pair_codes',
          'claude_codes',
          'claude_tokens',
          'claude_places',
          'claude_ops',
        ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
      );
      await env.DB.prepare(
        `UPDATE state SET epoch = NULL, snapshot_key = NULL, snapshot_seq = 0, pruned_to = 0,
           used = 0, pair_failures = 0`,
      ).run();
    },
  };
}

export function requestVia(
  local: LocalWorker,
  auth: () => Record<string, string>,
): (request: SyncRequest) => Promise<SyncResponse> {
  return async ({ method, path, headers, body }) => {
    const response = await local.fetch(path, {
      method,
      headers: { ...auth(), ...headers },
      body: body as BodyInit | undefined,
      ...(body ? { duplex: 'half' } : {}),
    } as RequestInit);
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  };
}
