import { getPlatformProxy } from 'wrangler';
import type { SyncRequest, SyncResponse } from '../../src/platform/types';
import type { Env } from '../src/env';
import worker from '../src/index';

/** The real Worker code against Cloudflare's local D1 and R2 (no network, nothing deployed). */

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
  const proxy = await getPlatformProxy<Env>({
    configPath: 'cloud/tests/wrangler.test.jsonc',
    persist: false,
  });
  const env: Env = {
    DB: proxy.env.DB,
    FILES: bufferStreams(proxy.env.FILES),
    ASSETS: proxy.env.ASSETS,
    SETUP_KEY,
  };
  const call = (path: string, init: RequestInit): Promise<Response> =>
    worker.fetch(
      new Request(`${ORIGIN}${path}`, init) as unknown as Parameters<typeof worker.fetch>[0],
      env,
    ) as unknown as Promise<Response>;
  return {
    env,
    fetch: call,
    dispose: () => proxy.dispose(),
    async reset() {
      const list = await env.FILES.list();
      if (list.objects.length > 0) await env.FILES.delete(list.objects.map((o) => o.key));
      await call('/api/pair', {
        method: 'POST',
        headers: { Origin: ORIGIN },
        body: JSON.stringify({ code: 'x' }),
      }); // makes the tables
      await env.DB.batch(
        ['files', 'changes', 'requests', 'inbox', 'devices', 'pair_codes'].map((t) =>
          env.DB.prepare(`DELETE FROM ${t}`),
        ),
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
