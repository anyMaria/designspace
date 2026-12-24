import type {
  FolderListing,
  ImportResult,
  LibraryInfo,
  Platform,
  SyncBackend,
} from '@/platform/types';
import { BrowserShell, notSupported } from './BrowserShell';
import { DevSync } from './devSync';
import { SqlJsDb } from './sqljsDb';
import {
  idbDelete,
  idbEntries,
  idbGet,
  idbHas,
  idbSet,
  STORE_CACHE,
  STORE_MEDIA,
} from './idbStore';
import { guessMime } from '@/lib/mime';
import { newId } from '@/lib/ids';
import { logger } from '@/lib/logger';

const LIBRARY_KEY = 'designspace.library';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export class BrowserPlatform extends BrowserShell implements Platform {
  readonly kind = 'browser';
  readonly db: Platform['db'];
  readonly sync?: SyncBackend;
  private sqljs: SqlJsDb;
  private libraryInfo: LibraryInfo | null = null;
  private objectUrls = new Map<string, string>();
  private hydrated: Promise<void> | null = null;

  constructor() {
    super();
    this.sqljs = new SqlJsDb();
    this.db = this.sqljs;
    if (new URLSearchParams(location.search).get('sync') === 'dev') {
      this.sync = new DevSync((name, bytes) => this.media.importBytes(name, bytes));
      // Connecting makes a backup first, which a browser tab has nowhere to put.
      const none = { id: '', path: '', createdAt: '', sizeBytes: 0 };
      this.backups = { ...this.backups, now: () => Promise.resolve(none) };
    }
    window.addEventListener('beforeunload', () => {
      void this.sqljs.flush();
    });
  }

  protected libraryId(): string {
    return this.libraryInfo?.id ?? '';
  }

  library = {
    current: (): LibraryInfo | null => this.libraryInfo,
    create: async (_path?: string): Promise<LibraryInfo> => {
      const info: LibraryInfo = { id: newId(), path: 'browser://library', name: 'Library' };
      this.libraryInfo = info;
      await idbSet('kv', LIBRARY_KEY, info);
      return info;
    },
    open: async (): Promise<LibraryInfo> => {
      await this.hydrateObjectUrls();
      const saved = await idbGet<LibraryInfo>('kv', LIBRARY_KEY);
      if (saved) {
        this.libraryInfo = saved;
        return saved;
      }
      return this.library.create();
    },
    recent: async (): Promise<LibraryInfo[]> => {
      const saved = await idbGet<LibraryInfo>('kv', LIBRARY_KEY);
      return saved ? [saved] : [];
    },
  };

  media = {
    importPaths: (_paths: string[]): Promise<ImportResult[]> => notSupported('media.importPaths'),
    importFile: async (file: File): Promise<ImportResult> => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return this.media.importBytes(file.name, bytes);
    },
    importBytes: async (name: string, bytes: Uint8Array): Promise<ImportResult> => {
      const hash = await sha256Hex(bytes);
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const relPath = `media/${yyyy}/${mm}/${newId()}-${name}`;
      const mime = guessMime(name);
      // ArrayBuffer copy avoids the "detached buffer" trap when the caller reuses `bytes`.
      const blob = new Blob([bytes.slice()], { type: mime });
      await idbSet(STORE_MEDIA, relPath, blob);
      this.cacheObjectUrl(STORE_MEDIA, relPath, blob);
      return { relPath, hash, size: bytes.byteLength, mime };
    },
    importUrl: (_url: string): Promise<ImportResult> => notSupported('media.importUrl'),
    originalUrl: (relPath: string): string => this.objectUrlFor(STORE_MEDIA, relPath),
    reveal: (): Promise<void> => notSupported('media.reveal'),
    // No Recycle Bin in a browser tab — this is the closest equivalent (permanent, unlike the
    // real Windows build's trash::delete_all), and only ever reachable via "Delete forever" in
    // the Trash section, which already warns the owner it's permanent.
    purge: async (relPaths: string[]): Promise<void> => {
      for (const relPath of relPaths) {
        await idbDelete(STORE_MEDIA, relPath);
        this.objectUrls.delete(`${STORE_MEDIA}:${relPath}`);
      }
    },
    listFolder: (): Promise<FolderListing> => notSupported('media.listFolder'),
    readImage: (): Promise<ArrayBuffer> => notSupported('media.readImage'),
    readPdf: (): Promise<ArrayBuffer> => notSupported('media.readPdf'),
  };

  cache = {
    put: async (key: string, bytes: Uint8Array): Promise<void> => {
      const blob = new Blob([bytes.slice()]);
      await idbSet(STORE_CACHE, key, blob);
      this.cacheObjectUrl(STORE_CACHE, key, blob);
    },
    has: async (keys: string[]): Promise<boolean[]> =>
      Promise.all(keys.map((k) => idbHas(STORE_CACHE, k))),
    // The version is ignored: blob URLs are replaced on every `put`.
    url: (key: string, _version?: number): string => this.objectUrlFor(STORE_CACHE, key),
    delete: async (keys: string[]): Promise<void> => {
      for (const key of keys) {
        await idbDelete(STORE_CACHE, key);
        this.objectUrls.delete(`${STORE_CACHE}:${key}`);
      }
    },
    pruneOrphans: (): Promise<number> => Promise.resolve(0),
  };

  /** Recreates the blob URLs of everything kept in IndexedDB, so a reload still shows the pictures
   * and `cache.url` / `media.originalUrl` can stay synchronous. */
  private hydrateObjectUrls(): Promise<void> {
    this.hydrated ??= (async () => {
      for (const store of [STORE_MEDIA, STORE_CACHE])
        for (const [key, value] of await idbEntries<unknown>(store))
          if (value instanceof Blob && !this.objectUrls.has(`${store}:${key}`))
            this.cacheObjectUrl(store, key, value);
    })();
    return this.hydrated;
  }

  /** Caches a blob: URL for a store/key pair at write time, so `originalUrl`/`cache.url` — which
   * the Platform interface requires to be synchronous — can return it immediately afterwards.
   * A page reload loses this in-memory map; `hydrateObjectUrls` rebuilds it from IndexedDB. */
  private cacheObjectUrl(store: string, key: string, blob: Blob): void {
    this.objectUrls.set(`${store}:${key}`, URL.createObjectURL(blob));
  }

  private objectUrlFor(store: string, key: string): string {
    const existing = this.objectUrls.get(`${store}:${key}`);
    if (existing) return existing;
    logger.warn(`No cached blob URL for ${store}:${key} — was it imported/cached this session?`);
    return '';
  }
}
