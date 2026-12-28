import type {
  AppPaths,
  BackupInfo,
  FileFilter,
  LinkMeta,
  ProblemReportInfo,
} from '@/platform/types';
import { idbGet, idbSet } from './idbStore';

const MACHINE_SETTINGS_KEY = 'designspace.machineSettings';

export function notSupported(feature: string): never {
  throw new Error(`${feature} only works in the Windows app (docs/IMPLEMENTATION_PLAN.md §4.5).`);
}

/** The parts of `Platform` that are the same in every browser: the dev build and the web app for
 * phones and tablets. */
export abstract class BrowserShell {
  protected abstract libraryId(): string;

  net = {
    linkMeta: (url: string): Promise<LinkMeta> => {
      const domain = (() => {
        try {
          return new URL(url).hostname;
        } catch {
          return url;
        }
      })();
      return Promise.resolve({
        finalUrl: url,
        title: null,
        description: null,
        siteName: domain,
        imageUrl: null,
        imageCandidates: [],
        faviconUrl: null,
      });
    },
    enabled: (): boolean => false,
  };

  backups = {
    now: (_extraDestination?: string | null): Promise<BackupInfo> => notSupported('backups.now'),
    list: (): Promise<BackupInfo[]> => Promise.resolve([]),
    restore: (): Promise<void> => notSupported('backups.restore'),
  };

  dialogs = {
    openFiles: (_filters?: FileFilter[]): Promise<string[]> => notSupported('dialogs.openFiles'),
    openFolder: (): Promise<string | null> => notSupported('dialogs.openFolder'),
    saveFile: (defaultName: string, bytes: Uint8Array): Promise<boolean> => {
      const blob = new Blob([bytes.slice()]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = defaultName;
      a.click();
      URL.revokeObjectURL(url);
      return Promise.resolve(true);
    },
  };

  libraryExport = {
    zip: (): Promise<boolean> => notSupported('libraryExport.zip'),
  };

  app = {
    paths: (): Promise<AppPaths> => notSupported('app.paths'),
    openLogs: (): Promise<void> => notSupported('app.openLogs'),
    problemReportInfo: (): Promise<ProblemReportInfo> =>
      Promise.resolve({
        appVersion: __APP_VERSION__,
        os: 'browser',
        arch: '',
        webviewVersion: navigator.userAgent,
        libraryId: this.libraryId(),
        storedLibraryId: null,
        cacheFolderCount: 0,
        cacheFileCount: 0,
        models: [],
        logTail: '',
      }),
  };

  machineSettings = {
    read: (): Promise<string | null> =>
      idbGet<string>('kv', MACHINE_SETTINGS_KEY).then((v) => v ?? null),
    write: (json: string): Promise<void> => idbSet('kv', MACHINE_SETTINGS_KEY, json),
  };

  shell = {
    openExternal: (url: string): Promise<void> => {
      window.open(url, '_blank', 'noopener,noreferrer');
      return Promise.resolve();
    },
  };

  window = (() => {
    // `?fakeFullscreen` keeps the state in memory, so the browser's own Esc handling never
    // interferes with end-to-end tests (Patch 3 · A2).
    const fake =
      typeof location !== 'undefined' && new URLSearchParams(location.search).has('fakeFullscreen');
    let fakeOn = false;
    const fakeListeners = new Set<(on: boolean) => void>();
    return {
      isFullscreen: (): Promise<boolean> =>
        Promise.resolve(fake ? fakeOn : document.fullscreenElement !== null),
      setFullscreen: async (on: boolean): Promise<void> => {
        if (fake) {
          fakeOn = on;
          fakeListeners.forEach((cb) => cb(on));
          return;
        }
        if (on && document.fullscreenElement === null) {
          await document.documentElement.requestFullscreen();
        } else if (!on && document.fullscreenElement !== null) {
          await document.exitFullscreen();
        }
      },
      onFullscreenChange: (cb: (on: boolean) => void): (() => void) => {
        if (fake) {
          fakeListeners.add(cb);
          return () => fakeListeners.delete(cb);
        }
        const handler = () => cb(document.fullscreenElement !== null);
        document.addEventListener('fullscreenchange', handler);
        return () => document.removeEventListener('fullscreenchange', handler);
      },
      focus: (): Promise<void> => Promise.resolve(),
    };
  })();

  clipboard = {
    readImage: async (): Promise<Uint8Array | null> => {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const type = item.types.find((t) => t.startsWith('image/'));
          if (type) {
            const blob = await item.getType(type);
            return new Uint8Array(await blob.arrayBuffer());
          }
        }
      } catch {
        // Clipboard permission denied or unavailable — the paste handler falls back to text/files.
      }
      return null;
    },
    readText: async (): Promise<string | null> => {
      try {
        return await navigator.clipboard.readText();
      } catch {
        return null;
      }
    },
    writeText: async (text: string): Promise<void> => {
      await navigator.clipboard.writeText(text);
    },
    writeImage: async (bytes: Uint8Array, mime: string): Promise<void> => {
      // Re-encode to PNG — the Clipboard API's ClipboardItem support for arbitrary source
      // mime types (e.g. image/jpeg) is inconsistent across browsers; PNG always works.
      const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mime }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    },
  };
}
