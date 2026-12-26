import type { SyncBackend, SyncRequest } from '@/platform/types';
import type { ClaimedOp, ClaudeStatus, SharedPlace } from './claudeTypes';

/** The Worker's side of the conversation (cloud/src), typed. */

/** `code` is the Worker's error code, or `offline` when it could not be reached at all. */
export class SyncError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Sync: ${code}`);
    this.code = code;
  }
}

export interface StorageInfo {
  used: number;
  free: number;
  warn: number;
  warnHigh: number;
  stop: number;
}

export interface Pickup {
  hash: string;
  size: number;
  type: string;
  name: string | null;
}

export interface PullResponse {
  status: 'ok' | 'new_library' | 'too_old';
  epoch: string;
  snapshotSeq: number;
  storage: StorageInfo;
  cursor: number;
  more: boolean;
  changes: { seq: number; body: string }[];
  /** Originals that have not reached the PC yet. */
  waiting: number;
  pickups: Pickup[];
  requests: string[];
  /** From the Apple Shortcut; `type` is null for a link or text. */
  inbox: { id: string; type: string | null; createdAt: number }[];
  /** Missing on a Worker that is older than this app. */
  claude?: ClaudeStatus;
  now: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  kind: 'pc' | 'phone' | 'tablet' | 'shortcut';
  created_at: number;
  last_seen_at: number;
}

export interface StorageDetails {
  used: number;
  kinds: { kind: string; count: number; bytes: number }[];
  largest: { key: string; size: number }[];
}

export interface InboxEntry {
  id: string;
  name: string | null;
  type: string | null;
  size: number | null;
  text: string | null;
}

export type FileState = 'uploading' | 'ready' | 'done';
export interface FileEntry {
  key: string;
  size: number;
  state: FileState;
  created_at: number;
}

export class SyncApi {
  private backend: SyncBackend;
  constructor(backend: SyncBackend) {
    this.backend = backend;
  }

  async raw(request: SyncRequest): ReturnType<SyncBackend['request']> {
    let response;
    try {
      response = await this.backend.request(request);
    } catch {
      throw new SyncError('offline');
    }
    if (response.status >= 400) {
      let code = `http_${response.status}`;
      try {
        const body = JSON.parse(new TextDecoder().decode(response.body)) as { error?: unknown };
        if (typeof body.error === 'string') code = body.error;
      } catch {
        // Not from the Worker's own code (Cloudflare's error page): keep the number.
      }
      throw new SyncError(code);
    }
    return response;
  }

  private async json<T>(method: string, path: string, data?: unknown): Promise<T> {
    const { body } = await this.raw({
      method,
      path,
      ...(data === undefined
        ? {}
        : {
            body: new TextEncoder().encode(JSON.stringify(data)),
            headers: { 'Content-Type': 'application/json' },
          }),
    });
    return JSON.parse(new TextDecoder().decode(body)) as T;
  }

  pull(epoch: string | null, cursor: number): Promise<PullResponse> {
    return this.json('GET', `/api/sync?epoch=${encodeURIComponent(epoch ?? '')}&cursor=${cursor}`);
  }

  async push(epoch: string, cursor: number, body: string): Promise<void> {
    await this.raw({
      method: 'POST',
      path: `/api/push?epoch=${encodeURIComponent(epoch)}&cursor=${cursor}`,
      body: new TextEncoder().encode(body),
    });
  }

  setSnapshot(key: string, epoch: string, seq: number): Promise<unknown> {
    return this.json('POST', '/api/snapshot', { key, epoch, seq });
  }

  async snapshot(): Promise<{ epoch: string; seq: number; body: Uint8Array<ArrayBuffer> }> {
    const { headers, body } = await this.raw({ method: 'GET', path: '/api/snapshot' });
    return { epoch: headers['x-epoch'] ?? '', seq: Number(headers['x-seq'] ?? 0), body };
  }

  async fileStates(keys: string[]): Promise<Map<string, FileState>> {
    const out = new Map<string, FileState>();
    for (let i = 0; i < keys.length; i += 200) {
      const { states } = await this.json<{ states: Record<string, FileState> }>(
        'POST',
        '/api/files/state',
        { keys: keys.slice(i, i + 200) },
      );
      for (const [key, state] of Object.entries(states)) out.set(key, state);
    }
    return out;
  }

  async allFiles(): Promise<Map<string, FileEntry>> {
    const out = new Map<string, FileEntry>();
    let after = '';
    for (;;) {
      const { files } = await this.json<{ files: FileEntry[] }>(
        'GET',
        `/api/files?after=${encodeURIComponent(after)}`,
      );
      for (const file of files) out.set(file.key, file);
      if (files.length < 1000) return out;
      after = files[files.length - 1].key;
    }
  }

  async deleteFiles(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 500)
      await this.json('POST', '/api/files/delete', { keys: keys.slice(i, i + 500) });
  }

  /** The copy that a phone sees: the PC needs it for a video that it can't play itself. */
  async light(hash: string): Promise<Blob> {
    const { body, headers } = await this.raw({ method: 'GET', path: `/_media/${hash}` });
    return new Blob([body], { type: headers['content-type'] ?? '' });
  }

  putFile(
    key: string,
    body: Uint8Array<ArrayBuffer>,
    type: string,
    sha256: string,
  ): Promise<{ state: FileState }> {
    return this.raw({
      method: 'PUT',
      path: `/api/files/${key}`,
      body,
      headers: { 'Content-Type': type, 'X-Size': String(body.byteLength), 'X-Sha256': sha256 },
    }).then((r) => JSON.parse(new TextDecoder().decode(r.body)) as { state: FileState });
  }

  startUpload(file: {
    key: string;
    size: number;
    type: string;
    name: string | null;
  }): Promise<{ state: FileState; uploadId?: string; partSize?: number }> {
    return this.json('POST', '/api/uploads', file);
  }

  async putPart(
    key: string,
    uploadId: string,
    part: number,
    body: Uint8Array<ArrayBuffer>,
  ): Promise<{ part: number; etag: string }> {
    const query = `key=${key}&uploadId=${encodeURIComponent(uploadId)}&part=${part}`;
    const r = await this.raw({ method: 'PUT', path: `/api/uploads?${query}`, body });
    return JSON.parse(new TextDecoder().decode(r.body)) as { part: number; etag: string };
  }

  completeUpload(
    key: string,
    uploadId: string,
    parts: { part: number; etag: string }[],
  ): Promise<unknown> {
    return this.json('POST', '/api/uploads/complete', { key, uploadId, parts });
  }

  confirm(hash: string, noLight: boolean): Promise<unknown> {
    return this.json('POST', '/api/confirm', { hash, noLight });
  }
  requestOriginal(hash: string, again = false): Promise<{ state: 'ready' | 'waiting' | 'failed' }> {
    return this.json('POST', '/api/requests', { hash, again });
  }
  requestFailed(hash: string): Promise<unknown> {
    return this.json('POST', '/api/requests', { hash, failed: true });
  }

  /** The exact version of a preview, or null when it isn't online (yet). */
  async thumb(
    itemId: string,
    size: string,
    version: number,
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    try {
      const path = `/_thumb/${itemId}/${size}?v=${version}&exact=1`;
      return (await this.raw({ method: 'GET', path })).body;
    } catch (err) {
      if (err instanceof SyncError && err.code === 'not_online') return null;
      throw err;
    }
  }

  claimInbox(id: string): Promise<InboxEntry> {
    return this.json('POST', `/api/inbox/${id}/claim`);
  }
  inboxFile(id: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.raw({ method: 'GET', path: `/api/inbox/${id}/file` }).then((r) => r.body);
  }
  finishInbox(id: string): Promise<unknown> {
    return this.json('DELETE', `/api/inbox/${id}`);
  }

  claudeStatus(): Promise<ClaudeStatus> {
    return this.json('GET', '/api/claude');
  }
  claudeCode(): Promise<{ code: string; expiresAt: number }> {
    return this.json('POST', '/api/claude/code');
  }
  disconnectClaude(): Promise<unknown> {
    return this.json('DELETE', '/api/claude');
  }
  claimFromClaude(): Promise<{ ops: ClaimedOp[] }> {
    return this.json('POST', '/api/claude/claim?links=1'); // see ClaudeOp.linked
  }
  finishForClaude(id: string): Promise<unknown> {
    return this.json('DELETE', `/api/claude/ops/${id}`);
  }
  claudePicture(file: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.raw({ method: 'GET', path: `/api/claude/files/${file}` }).then((r) => r.body);
  }
  shareWithClaude(place: SharedPlace, hash: string): Promise<unknown> {
    return this.json('PUT', `/api/claude/places/${place.id}`, { hash, place });
  }
  unshareWithClaude(id: string): Promise<unknown> {
    return this.json('DELETE', `/api/claude/places/${id}`);
  }

  storage(): Promise<StorageDetails> {
    return this.json('GET', '/api/storage');
  }
  devices(): Promise<{ me: string; devices: DeviceInfo[] }> {
    return this.json('GET', '/api/devices');
  }
  removeDevice(id: string): Promise<unknown> {
    return this.json('DELETE', `/api/devices/${id}`);
  }
  pairCode(): Promise<{ code: string; expiresAt: number }> {
    return this.json('POST', '/api/pair-code');
  }
  pair(code: string, name: string, kind: 'phone' | 'tablet'): Promise<{ id: string; num: number }> {
    return this.json('POST', '/api/pair', { code, name, kind });
  }
  shortcutKey(): Promise<{ id: string; token: string }> {
    return this.json('POST', '/api/shortcut');
  }
  wipe(): Promise<{ more: boolean }> {
    return this.json('POST', '/api/wipe');
  }
}
