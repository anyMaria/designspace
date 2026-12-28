/**
 * The Platform abstraction — see docs/IMPLEMENTATION_PLAN.md §4.5. Everything the UI needs from
 * the outside world goes through this interface, implemented once for Tauri (src-tauri IPC +
 * media:// protocol) and once for the browser dev build (sql.js + IndexedDB). Nothing in
 * src/features, src/state or src/commands should import 'tauri' or 'sql.js' directly.
 */

export interface DbRow {
  [column: string]: string | number | null | Uint8Array;
}

export interface DbStatement {
  sql: string;
  params?: unknown[];
}

export interface LibraryInfo {
  id: string;
  path: string;
  name: string;
}

export interface ImportResult {
  relPath: string;
  hash: string;
  size: number;
  mime: string;
  duplicateOf?: string;
}

export interface LinkMeta {
  finalUrl: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
  /** Every picture the page offers, best first (Patch 3 · B3). Links fetched before v0.16 lack it. */
  imageCandidates?: string[];
  faviconUrl: string | null;
  /** Who made it, as the page or the site says. Links fetched before v0.27 lack it. */
  author?: string | null;
  /** Set by the app when the link was read: which fetcher made this (2 = Patch 3's) … */
  fetcherV?: number;
  /** … and that no picture could be found or downloaded for it. */
  noPicture?: boolean;
  /** Its video or pictures: being downloaded (so a restart carries on), that didn't work, or that
   * the owner wants it to stay a link. */
  files?: 'wanted' | 'failed' | 'kept';
  /** Why it didn't work, and what JDownloader said. */
  filesProblem?: { code: string; note?: string };
  /** The owner wants it however large it is. */
  filesAnySize?: boolean;
}

export interface DownloadProgress {
  loaded: number;
  /** 0 when it isn't known. */
  total: number;
}

export interface DownloadedFile extends ImportResult {
  name: string;
}

export interface JdStatus extends DownloadProgress {
  /** `found`: JDownloader read the page but hasn't started. `offline`: what it found can't be had.
   * `empty`: nothing there (yet). */
  phase: 'searching' | 'found' | 'offline' | 'downloading' | 'finished' | 'empty';
  /** It is still reading pages, of this link or of another. */
  collecting: boolean;
  /** What JDownloader itself says, in its own language. */
  note: string | null;
  /** What the author wrote with the post, where JDownloader reads it. */
  caption: string | null;
}

export interface JdDevice {
  id: string;
  name: string;
}

export interface JdAccount {
  email: string;
  /** The JDownloader that gets the links; `null` when none is running. */
  device: JdDevice | null;
  devices: JdDevice[];
}

/** JDownloader on this PC, reached through the owner's MyJDownloader account. `job` is the id of
 * the link the files are for. */
export interface JDownloaderBackend {
  /** Who is signed in; doesn't use the network. */
  account(): Promise<JdAccount | null>;
  /** The password is only used for this and isn't kept. */
  signIn(email: string, password: string): Promise<JdAccount>;
  /** Looks again which JDownloaders are running, and switches to `choose` if given. */
  refresh(choose?: string): Promise<JdAccount>;
  signOut(): Promise<void>;
  add(job: string, url: string): Promise<void>;
  /** By job. One question for all of them. */
  statuses(jobs: string[]): Promise<Record<string, JdStatus>>;
  /** Takes over a link that JDownloader had already, because it watches the clipboard. */
  adopt(job: string, url: string): Promise<boolean>;
  /** Starts what JDownloader found but keeps waiting. */
  start(job: string): Promise<void>;
  /** Copies what was downloaded into the library. */
  collect(job: string): Promise<DownloadedFile[]>;
  /** Takes the job off JDownloader's lists and removes its folder. */
  forget(job: string): Promise<void>;
}

export interface BackupInfo {
  id: string;
  path: string;
  createdAt: string;
  sizeBytes: number;
}

export interface FolderListing {
  paths: string[];
  skipped: number;
}

export interface ProblemReportInfo {
  appVersion: string;
  os: string;
  arch: string;
  webviewVersion: string | null;
  libraryId: string;
  storedLibraryId: string | null;
  cacheFolderCount: number;
  cacheFileCount: number;
  logTail: string;
}

export interface AppPaths {
  appLocalDataDir: string;
  logsDir: string;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** A file that can be read a piece at a time (originals can be gigabytes). */
export interface FileSource {
  size: number;
  type: string;
  slice(start: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
}

export interface SyncRequest {
  method: string;
  /** Always a path on the owner's own Worker, never a full address. */
  path: string;
  headers?: Record<string, string>;
  body?: Uint8Array<ArrayBuffer>;
}
export interface SyncResponse {
  status: number;
  /** Lower-case names. */
  headers: Record<string, string>;
  body: Uint8Array<ArrayBuffer>;
}

/** How a device reaches the owner's Cloudflare Worker (docs/SYNC_PLAN.md). The PC goes through
 * Rust, which keeps the address and the key; the web app talks to the server it came from. */
export interface SyncBackend {
  role: 'pc' | 'web';
  /** The Worker's address and this device's number when it is connected, else null. The web app
   * doesn't know its number after a restart (`sync_state` does): it says 0. */
  status(): Promise<{ address: string; num: number } | null>;
  request(request: SyncRequest): Promise<SyncResponse>;
  disconnect(): Promise<void>;

  /** An original that is on this device, else null. */
  source(relPath: string): Promise<FileSource | null>;
  /** A preview that is on this device, else null. */
  readCache(key: string): Promise<Uint8Array<ArrayBuffer> | null>;

  /** PC only: claims the Worker with the setup key and remembers it for this library. */
  connect?(address: string, setupKey: string): Promise<{ address: string; num: number }>;
  /** PC only: downloads an original straight into the library folder, after checking that its
   * SHA-256 is `hash`. */
  pickUp?(hash: string, name: string): Promise<ImportResult>;

  /** Web only: a lighter copy this device made, so it isn't downloaded again. */
  putLight?(hash: string, bytes: Uint8Array<ArrayBuffer>, type: string): Promise<void>;
  /** Web only: the original has reached the PC, so this device lets go of it. */
  dropOriginal?(hash: string): Promise<void>;
}

export interface Platform {
  kind: 'tauri' | 'browser' | 'web';

  /** Missing where sync isn't available (the browser dev build). */
  sync?: SyncBackend;

  db: {
    select<T extends DbRow = DbRow>(sql: string, params?: unknown[]): Promise<T[]>;
    execute(sql: string, params?: unknown[]): Promise<{ changes: number }>;
    batch(statements: DbStatement[]): Promise<void>;
  };

  library: {
    current(): LibraryInfo | null;
    create(path?: string): Promise<LibraryInfo>;
    open(path?: string): Promise<LibraryInfo>;
    recent(): Promise<LibraryInfo[]>;
  };

  media: {
    importPaths(paths: string[]): Promise<ImportResult[]>;
    importFile(file: File, onProgress?: (p: number) => void): Promise<ImportResult>;
    importBytes(name: string, bytes: Uint8Array): Promise<ImportResult>;
    importUrl(url: string): Promise<ImportResult>;
    originalUrl(relPath: string): string;
    /** Web app only: the original as a file on disk, so it needn't be read into memory. */
    originalFile?(relPath: string): Promise<Blob | null>;
    /** Web app only: lets go of a file that was just stored and turned out to be in the library
     * already, unless this device still has to send it. */
    releaseCopy?(hash: string): Promise<void>;
    reveal(relPath: string): Promise<void>;
    purge(relPaths: string[]): Promise<void>;
    /** Recursive folder listing for the Folder… entry point (§2.3) — Tauri only. */
    listFolder(path: string): Promise<FolderListing>;
    /** The bytes of a picture chosen with the file dialog, for sampling colours (Color studio) —
     * never stored in the library. Tauri only: only picture formats, at most 64 MB. */
    readImage(path: string): Promise<ArrayBuffer>;
    /** The bytes of a PDF picked with the file dialog (Patch 2 · G2); Tauri only. */
    readPdf(path: string): Promise<ArrayBuffer>;
  };

  cache: {
    put(key: string, bytes: Uint8Array): Promise<void>;
    has(keys: string[]): Promise<boolean[]>;
    /** `version` (an item's `thumbV`) is added to the URL so a re-made thumbnail never shows stale. */
    url(key: string, version?: number): string;
    delete(keys: string[]): Promise<void>;
    /** Removes cache folders of libraries that are no longer in use. Returns how many. */
    pruneOrphans(): Promise<number>;
  };

  net: {
    linkMeta(url: string): Promise<LinkMeta>;
    enabled(): boolean;
    /** Windows app only: a link that leads straight to a file. */
    downloadFile?(
      job: string,
      url: string,
      onProgress: (p: DownloadProgress) => void,
    ): Promise<DownloadedFile>;
    /** Windows app only. */
    jd?: JDownloaderBackend;
  };

  backups: {
    /** `extraDestination` (§5.4): an optional second folder (e.g. a OneDrive folder) that also
     * receives a copy of the backup, best-effort — a failure to copy there never fails the
     * backup itself. */
    now(extraDestination?: string | null): Promise<BackupInfo>;
    list(): Promise<BackupInfo[]>;
    restore(id: string): Promise<void>;
  };

  dialogs: {
    openFiles(filters?: FileFilter[]): Promise<string[]>;
    openFolder(): Promise<string | null>;
    saveFile(defaultName: string, bytes: Uint8Array): Promise<boolean>;
  };

  /** §5.4's library export (M7): a JSON file with all metadata, optionally zipped with the
   * media. The JSON itself is assembled by `src/features/export/exportLibrary.ts` from ordinary
   * `db.select` queries; only the ZIP variant needs a platform command, since streaming the
   * (potentially gigabytes-large) `media/` folder into an archive needs direct filesystem
   * access. Returns `false` if the owner cancels the Save dialog, matching `dialogs.saveFile`. */
  libraryExport: {
    zip(manifestJson: string, defaultName: string): Promise<boolean>;
  };

  shell: {
    openExternal(url: string): Promise<void>;
  };

  /** §2.14's Settings → About: "Open logs folder." */
  app: {
    paths(): Promise<AppPaths>;
    openLogs(): Promise<void>;
    problemReportInfo(): Promise<ProblemReportInfo>;
  };

  /** §5.5's machine settings (window/wheel mode/reduce motion/etc., as opposed to the library's
   * own `meta.settings`) — a single opaque JSON blob whose shape the frontend owns (see
   * `src/state/loadMachineSettings.ts`), mirroring `db.select`'s "thin bridge" pattern.
   * `read()` returns `null` when nothing has been saved yet. */
  machineSettings: {
    read(): Promise<string | null>;
    write(json: string): Promise<void>;
  };

  /** Immersive full screen (Patch 1 · B1). In the browser it uses the Fullscreen API, which only
   * works from a click or key press. */
  window: {
    isFullscreen(): Promise<boolean>;
    setFullscreen(on: boolean): Promise<void>;
    /** Called whenever full screen turns on or off (also when the OS or the browser leaves it).
     * Returns an unsubscribe function. */
    onFullscreenChange(cb: (on: boolean) => void): () => void;
    /** Gives the window keyboard focus again (a style change can leave WebView2 without it). */
    focus(): Promise<void>;
    /** Windows app only: closing the window hides it, with an icon next to the clock. */
    setKeepRunning?(on: boolean): Promise<void>;
    /** Windows app only: the window becomes small and stays on top (Quick add), or is itself again. */
    setQuick?(on: boolean): Promise<void>;
    /** Windows app only: the small window goes to the next corner of the screen. */
    nextQuickCorner?(): Promise<void>;
    /** Windows app only: called when that happened, also through the keyboard shortcut. */
    onQuickChange?(cb: (on: boolean) => void): () => void;
    /** Windows app only: the keys that open Quick add from any program, or `null` for none.
     * `false`: another program already uses them. */
    setQuickShortcut?(keys: string | null): Promise<boolean>;
  };

  clipboard: {
    readImage(): Promise<Uint8Array | null>;
    readText(): Promise<string | null>;
    /** Windows app only: goes up each time something is copied, in any program. */
    changeCount?(): Promise<number>;
    /** `bytes` is an encoded image file (PNG/JPEG/…), not raw pixels — the context menu's
     * "Copy image" (§2.4). */
    writeImage(bytes: Uint8Array, mime: string): Promise<void>;
    /** A swatch's "Click copies the HEX" (§2.11, §4.2). */
    writeText(text: string): Promise<void>;
  };
}
