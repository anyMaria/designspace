import { invoke } from '@tauri-apps/api/core';
import type {
  FileSource,
  ImportResult,
  SyncBackend,
  SyncRequest,
  SyncResponse,
} from '@/platform/types';

/** Undoes `pack` in src-tauri/src/sync.rs: the length of the JSON, the JSON, the body. */
export function unpackResponse(packed: ArrayBuffer): SyncResponse {
  const length = new DataView(packed).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(packed, 4, length))) as {
    status: number;
    headers: Record<string, string>;
  };
  return { ...head, body: new Uint8Array(packed, 4 + length) };
}

/** The PC's way to the Worker. Rust adds the key; nothing here ever sees it. */
export class TauriSync implements SyncBackend {
  readonly role = 'pc';

  status(): Promise<{ address: string; num: number } | null> {
    return invoke('sync_status');
  }

  async request({ method, path, headers, body }: SyncRequest): Promise<SyncResponse> {
    const head = encodeURIComponent(JSON.stringify({ method, path, headers: headers ?? {} }));
    const packed = await invoke<ArrayBuffer>('sync_request', body ?? new Uint8Array(), {
      headers: { 'x-head': head },
    });
    return unpackResponse(packed);
  }

  connect(address: string, setupKey: string): Promise<{ address: string; num: number }> {
    return invoke('sync_connect', { address, setupKey });
  }

  disconnect(): Promise<void> {
    return invoke('sync_disconnect');
  }

  pickUp(hash: string, name: string): Promise<ImportResult> {
    return invoke('sync_pick_up', { hash, name });
  }

  async source(relPath: string): Promise<FileSource | null> {
    const size = await invoke<number | null>('media_size', { relPath });
    if (size === null) return null;
    return {
      size,
      type: '',
      slice: async (start, end) =>
        new Uint8Array(await invoke<ArrayBuffer>('media_read_range', { relPath, start, end })),
    };
  }

  async readCache(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const bytes = await invoke<ArrayBuffer>('cache_read', { key });
    return bytes.byteLength > 0 ? new Uint8Array(bytes) : null;
  }
}
