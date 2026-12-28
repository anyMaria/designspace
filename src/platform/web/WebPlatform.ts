import type {
  DbRow,
  FileSource,
  FolderListing,
  ImportResult,
  LibraryInfo,
  LinkMeta,
  Platform,
  SyncBackend,
  SyncRequest,
  SyncResponse,
} from '@/platform/types';
import { BrowserShell, notSupported } from '@/platform/browser/BrowserShell';
import { guessMime } from '@/lib/mime';
import { hashFromPath, itemIdFromCoverPath, remoteFilePath } from '@/sync/paths';
import { MEDIA_CACHE, mediaKey, ORIGINALS, THUMB_CACHE, thumbUrl } from './paths';
import type { StoreAnswer, StoreRequest } from './store.worker';
import { WebDb } from './webDb';

/** The web app on a phone or tablet. The library is in the browser's private storage, files come
 * from there or from the Worker that served the page; the service worker (src/web/sw.ts) finds out
 * which. */
export class WebPlatform extends BrowserShell implements Platform {
  readonly kind = 'web';
  readonly db: Platform['db'];
  readonly sync: SyncBackend;
  private webDb = new WebDb();

  constructor() {
    super();
    this.db = this.webDb.db;
    this.sync = new WebSync(this);
  }

  protected libraryId(): string {
    return 'web';
  }

  private info: LibraryInfo = { id: 'web', name: 'Library', path: location.host };

  library = {
    current: (): LibraryInfo | null => this.info,
    create: (): Promise<LibraryInfo> => notSupported('library.create'),
    open: async (): Promise<LibraryInfo> => {
      await this.webDb.open();
      return this.info;
    },
    recent: (): Promise<LibraryInfo[]> => Promise.resolve([this.info]),
  };

  media = {
    importPaths: (): Promise<ImportResult[]> => notSupported('media.importPaths'),
    importFile: async (file: File): Promise<ImportResult> => {
      const { hash, size } = await storeOriginal(file);
      return {
        hash,
        size,
        relPath: remoteFilePath(hash, file.name),
        mime: file.type || guessMime(file.name),
      };
    },
    importBytes: (name: string, bytes: Uint8Array): Promise<ImportResult> =>
      this.media.importFile(new File([bytes.slice()], name)),
    importUrl: (): Promise<ImportResult> => notSupported('media.importUrl'),
    originalUrl: (relPath: string): string => {
      const itemId = itemIdFromCoverPath(relPath);
      return itemId ? thumbUrl(itemId, 't512', 0) : `/_media/${relPath.slice('cloud/'.length)}`;
    },
    originalFile: (relPath: string): Promise<Blob | null> => readOriginal(relPath),
    releaseCopy: async (hash: string): Promise<void> => {
      // "safe": the PC has it. Anything else, or not listed yet, is only here.
      const rows = await this.db.select(
        "SELECT 1 FROM cloud_files WHERE hash = ? AND original = 'safe'",
        [hash],
      );
      if (rows.length > 0) await this.sync.dropOriginal?.(hash);
    },
    reveal: (): Promise<void> => notSupported('media.reveal'),
    purge: (): Promise<void> => notSupported('media.purge'),
    listFolder: (): Promise<FolderListing> => notSupported('media.listFolder'),
    readImage: (): Promise<ArrayBuffer> => notSupported('media.readImage'),
    readPdf: (): Promise<ArrayBuffer> => notSupported('media.readPdf'),
  };

  cache = {
    /** A preview is always put here just before its item's version goes up by one. */
    put: async (key: string, bytes: Uint8Array): Promise<void> => {
      const [size, itemId] = key.split('/');
      const cache = await caches.open(THUMB_CACHE);
      const url = thumbUrl(itemId, size, (await this.thumbVersion(itemId)) + 1);
      await cache.delete(url, { ignoreSearch: true });
      await cache.put(
        url,
        new Response(bytes.slice(), { headers: { 'Content-Type': pictureType(bytes) } }),
      );
    },
    has: (keys: string[]): Promise<boolean[]> => Promise.resolve(keys.map(() => true)),
    url: (key: string, version = 0): string => {
      const [size, itemId] = key.split('/');
      return thumbUrl(itemId, size, version);
    },
    delete: (): Promise<void> => Promise.resolve(),
    pruneOrphans: (): Promise<number> => Promise.resolve(0),
  };

  async thumbVersion(itemId: string): Promise<number> {
    const [row] = await this.db.select<DbRow>('SELECT thumb_v FROM items WHERE id = ?', [itemId]);
    return Number(row?.thumb_v ?? 0);
  }

  net = {
    linkMeta: (): Promise<LinkMeta> => notSupported('net.linkMeta'),
    enabled: (): boolean => false,
  };

  /** Signing out: nothing of the library stays on the device. */
  async erase(): Promise<void> {
    await this.webDb.erase();
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(ORIGINALS, { recursive: true }).catch(() => undefined);
    await Promise.all([caches.delete(THUMB_CACHE), caches.delete(MEDIA_CACHE)]);
    localStorage.clear();
  }
}

function pictureType(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  return bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : 'image/webp';
}

function storeOriginal(file: File): Promise<{ hash: string; size: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./store.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<StoreAnswer>) => {
      worker.terminate();
      if (event.data.ok) resolve(event.data);
      else reject(new Error(event.data.error));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || 'Storing the file failed'));
    };
    worker.postMessage({ file } satisfies StoreRequest);
  });
}

async function readOriginal(relPath: string): Promise<File | null> {
  const hash = hashFromPath(relPath);
  if (!hash) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(ORIGINALS);
    return await (await folder.getFileHandle(hash)).getFile();
  } catch {
    return null; // not on this device
  }
}

class WebSync implements SyncBackend {
  readonly role = 'web';
  private platform: WebPlatform;
  constructor(platform: WebPlatform) {
    this.platform = platform;
  }

  status(): Promise<{ address: string; num: number }> {
    return Promise.resolve({ address: location.origin, num: 0 });
  }

  async request({ method, path, headers, body }: SyncRequest): Promise<SyncResponse> {
    const response = await fetch(path, { method, headers, body, cache: 'no-store' });
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  }

  disconnect(): Promise<void> {
    return this.platform.erase();
  }

  async source(relPath: string): Promise<FileSource | null> {
    const file = await readOriginal(relPath);
    return (
      file && {
        size: file.size,
        type: '',
        slice: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
      }
    );
  }

  async readCache(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const [size, itemId] = key.split('/');
    const cache = await caches.open(THUMB_CACHE);
    const url = thumbUrl(itemId, size, await this.platform.thumbVersion(itemId));
    const found = await cache.match(url);
    return found ? new Uint8Array(await found.arrayBuffer()) : null;
  }

  async putLight(hash: string, bytes: Uint8Array<ArrayBuffer>, type: string): Promise<void> {
    const cache = await caches.open(MEDIA_CACHE);
    await cache.put(
      mediaKey(hash),
      new Response(bytes, {
        headers: { 'Content-Type': type, 'Content-Length': String(bytes.byteLength) },
      }),
    );
  }

  async dropOriginal(hash: string): Promise<void> {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(ORIGINALS, { create: true });
    await folder.removeEntry(hash).catch(() => undefined);
  }
}
