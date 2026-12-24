import type {
  FileSource,
  ImportResult,
  SyncBackend,
  SyncRequest,
  SyncResponse,
} from '@/platform/types';
import { idbGet, STORE_CACHE, STORE_MEDIA } from './idbStore';

const KEY = 'designspace.dev.sync';

interface Connection {
  address: string;
  num: number;
  token: string;
}

/** Plays the PC's part in the browser dev build (`?sync=dev`), so that syncing can be tried and
 * tested without Windows: `pnpm sync:dev` runs the Worker, and Vite passes `/api` on
 * to it. The desktop app never uses this: there Rust keeps the key. */
export class DevSync implements SyncBackend {
  readonly role = 'pc';
  private readonly store: (name: string, bytes: Uint8Array) => Promise<ImportResult>;

  constructor(store: (name: string, bytes: Uint8Array) => Promise<ImportResult>) {
    this.store = store;
  }

  private connection(): Connection | null {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Connection | null;
  }

  status(): Promise<{ address: string; num: number } | null> {
    const saved = this.connection();
    return Promise.resolve(saved && { address: saved.address, num: saved.num });
  }

  async request({ method, path, headers, body }: SyncRequest): Promise<SyncResponse> {
    const token = this.connection()?.token ?? '';
    const response = await fetch(path, {
      method,
      headers: { ...headers, Authorization: `Bearer ${token}` },
      body,
    });
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  }

  async connect(address: string, key: string): Promise<{ address: string; num: number }> {
    const response = await fetch('/api/setup', {
      method: 'POST',
      body: JSON.stringify({ key, name: 'PC' }),
    });
    const made = (await response.json()) as { num: number; token: string; error?: string };
    if (!response.ok) throw Object.assign(new Error('Setup failed'), { code: made.error });
    const connection: Connection = { address, num: made.num, token: made.token };
    localStorage.setItem(KEY, JSON.stringify(connection));
    return connection;
  }

  disconnect(): Promise<void> {
    localStorage.removeItem(KEY);
    return Promise.resolve();
  }

  async pickUp(hash: string, name: string): Promise<ImportResult> {
    const { status, body } = await this.request({ method: 'GET', path: `/api/originals/${hash}` });
    if (status !== 200) throw Object.assign(new Error('Not there'), { code: 'not_found' });
    const result = await this.store(name, body);
    if (result.hash !== hash) throw Object.assign(new Error('Damaged'), { code: 'bad_hash' });
    return result;
  }

  async source(relPath: string): Promise<FileSource | null> {
    const blob = await idbGet<Blob>(STORE_MEDIA, relPath);
    if (!blob) return null;
    return {
      size: blob.size,
      type: blob.type,
      slice: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
    };
  }

  async readCache(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const blob = await idbGet<Blob>(STORE_CACHE, key);
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  }
}
