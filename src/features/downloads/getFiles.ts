import type { DbRow, DownloadedFile, JDownloaderBackend, Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { createReplaceLinkCommand } from '@/commands/replaceLinkCommand';
import {
  createRow,
  currentPlacementSnapshot,
  fetchPlacementSnapshot,
  placeBatch,
} from '@/features/import/importItems';
import { detectMediaKind } from '@/lib/fileKinds';
import { isPost, leadsToFile } from '@/lib/linkKinds';
import { logger } from '@/lib/logger';
import { parseHttpUrl } from '@/lib/urlDetect';
import { useBoardStore } from '@/state/boardStore';
import { useDownloadStore } from '@/state/downloadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { useUiStore } from '@/state/uiStore';
import { en } from '@/i18n/en';

/** Getting the video or pictures behind a link. A link straight to a file is downloaded by the app;
 * a page goes to JDownloader. Meanwhile the link is on the map as usual, and the files take its
 * place when they are there. If it doesn't work out, the link simply stays. */

/** `reason` is an `AppError` code, or one of ours. */
class DownloadError extends Error {
  readonly reason: 'nothing' | 'stalled' | 'cancelled';
  constructor(reason: 'nothing' | 'stalled' | 'cancelled') {
    super(reason);
    this.reason = reason;
  }
}

const POLL_MS = 3000;
/** JDownloader found files but keeps them waiting: tell it to start. */
const NUDGE_AFTER = 4;
/** Nothing found, or found and not to be had. */
const NOTHING_AFTER = 20;
/** Ten minutes without a byte. Sites make you wait, and JDownloader has a queue of its own. */
const STALLED_AFTER = 200;
const LOST_AFTER = 5;
const AT_ONCE = 3;

const waiting: (() => void)[] = [];
let running = 0;

async function takeTurn(): Promise<void> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running++;
}

function endTurn(): void {
  running--;
  waiting.shift()?.();
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const isWanted = (id: string): boolean => useDownloadStore.getState().downloads.has(id);

/** Hands a page to JDownloader and waits for its files. After a restart it finds the job again by
 * its name instead of starting over. */
export async function filesFromPage(
  jd: JDownloaderBackend,
  job: string,
  url: string,
  onProgress: (progress: number | null) => void,
  wait = sleep,
): Promise<DownloadedFile[]> {
  let waited = 0; // polls in the same state
  let lost = 0;
  let last = '';
  try {
    if ((await jd.status(job)).phase === 'empty') await jd.add(job, url);
    for (;;) {
      await wait(POLL_MS);
      if (!isWanted(job)) throw new DownloadError('cancelled');
      let status;
      try {
        status = await jd.status(job);
        lost = 0;
      } catch (err) {
        if (++lost >= LOST_AFTER) throw err;
        continue;
      }
      const { phase, loaded, total } = status;
      if (phase === 'finished') return await jd.collect(job);
      const now = `${phase} ${loaded}`;
      waited = now === last ? waited + 1 : 0;
      last = now;
      onProgress(phase === 'downloading' && total > 0 ? loaded / total : null);
      if (phase === 'found' && waited === NUDGE_AFTER) await jd.start(job);
      if ((phase === 'found' || phase === 'empty') && waited >= NOTHING_AFTER)
        throw new DownloadError('nothing');
      if (waited >= STALLED_AFTER) throw new DownloadError('stalled');
    }
  } finally {
    await jd.forget(job).catch((err: unknown) => logger.warn('Clearing a download failed', err));
  }
}

/** Puts the files where the link is, and the link in the Trash. */
async function land(platform: Platform, link: Item, files: DownloadedFile[]): Promise<number> {
  const fresh = files.flatMap((file) => {
    const kind = detectMediaKind(file.name);
    return kind && kind !== 'font' && !file.duplicateOf ? [{ ...file, kind }] : [];
  });
  if (fresh.length === 0) return 0;
  const spots = await platform.db.select<DbRow>('SELECT * FROM placements WHERE item_id = ?', [
    link.id,
  ]);
  const libraryId = useLibraryStore.getState().libraryBoardId;
  const home = link.originBoardId ?? libraryId;
  const spot = spots.find((s) => s.board_id === home) ?? spots[0];
  if (!spot) return 0;
  const boardId = spot.board_id as string;
  const [x, y, w, h] = [spot.x, spot.y, spot.w, spot.h].map(Number);
  const isOpen = (useBoardStore.getState().currentBoardId ?? libraryId) === boardId;
  const occupied = (
    isOpen ? currentPlacementSnapshot() : await fetchPlacementSnapshot(platform, boardId)
  ).filter((p) => p.x !== x || p.y !== y); // the link itself makes way
  const rects = placeBatch({ x: x + w / 2, y: y + h / 2 }, fresh.length, occupied);

  const ids: string[] = [];
  for (const [i, file] of fresh.entries()) {
    ids.push(
      await createRow(
        platform,
        { boardId, boardOnly: !!link.originBoardId, rect: rects[i], z: Number(spot.z) + i },
        {
          kind: file.kind,
          relPath: file.relPath,
          fileName: file.name,
          hash: file.hash,
          size: file.size,
          mime: file.mime,
        },
      ),
    );
  }
  // Read again: the owner may have written a note or added tags meanwhile.
  const now = useLibraryStore.getState().items.get(link.id) ?? link;
  await useHistoryStore.getState().execute(createReplaceLinkCommand(platform, now, ids, boardId));
  return ids.length;
}

/** Remembered with the link, so a download goes on after a restart. */
async function mark(platform: Platform, id: string, files?: 'wanted' | 'failed'): Promise<void> {
  const item = useLibraryStore.getState().items.get(id);
  if (!item?.linkMeta || item.linkMeta.files === files) return;
  const linkMeta = { ...item.linkMeta, files };
  useLibraryStore.getState().upsertItem({ ...item, linkMeta });
  await platform.db.execute('UPDATE items SET link_meta = ? WHERE id = ?', [
    JSON.stringify(linkMeta),
    id,
  ]);
}

function codeOf(err: unknown): string {
  if (err instanceof DownloadError) return err.reason;
  if (typeof err === 'object' && err !== null && 'code' in err) return String(err.code);
  return 'unknown';
}

const REASONS: Record<string, string> = {
  nothing: en.downloads.nothing,
  jd_unreachable: en.downloads.noAnswer,
  jd_offline: en.downloads.notRunning,
  jd_sign_in: en.downloads.signInAgain,
  too_large: en.downloads.tooLarge,
};

function announceFailure(platform: Platform, id: string, host: string, code: string): void {
  const why = REASONS[code];
  useToastStore.getState().show(`${en.downloads.failed(host)}${why ? ` ${why}` : ''}`, {
    actionLabel: code === 'jd_sign_in' ? en.downloads.openSettings : en.link.tryAgain,
    onAction: () =>
      code === 'jd_sign_in'
        ? useUiStore.getState().openSettingsAt('contentNetwork')
        : void getFiles(platform, id),
    duration: 10000,
  });
}

/** How the files of this link can be had now, if at all. */
export function wayToFiles(platform: Platform, item: Item): 'direct' | 'page' | null {
  const url = item.kind === 'link' && item.url ? parseHttpUrl(item.url) : null;
  if (!url || useSettingsStore.getState().offlineMode) return null;
  if (leadsToFile(url)) return platform.net.downloadFile ? 'direct' : null;
  return platform.net.jd && useUiStore.getState().jdownloader ? 'page' : null;
}

export async function getFiles(platform: Platform, id: string): Promise<void> {
  const link = useLibraryStore.getState().items.get(id);
  const way = link && wayToFiles(platform, link);
  if (!link?.url || !way || isWanted(id)) return;
  const { set, remove } = useDownloadStore.getState();
  const host = new URL(link.url).hostname.replace(/^www\./, '');
  const progress = (value: number | null): void => {
    if (isWanted(id)) set(id, { host, progress: value });
  };
  set(id, { host, progress: null });
  await mark(platform, id, 'wanted');
  await takeTurn();
  try {
    if (!isWanted(id)) throw new DownloadError('cancelled');
    const files =
      way === 'direct'
        ? [
            await platform.net.downloadFile!(id, link.url, (p) =>
              progress(p.total > 0 ? p.loaded / p.total : null),
            ),
          ]
        : await filesFromPage(platform.net.jd!, id, link.url, progress);
    while (useQuickAddStore.getState().editing === id) await sleep(500);
    const current = useLibraryStore.getState().items.get(id);
    if (!isWanted(id) || !current || current.deletedAt) {
      const unused = files.filter((f) => !f.duplicateOf).map((f) => f.relPath);
      if (unused.length > 0) await platform.media.purge(unused);
      throw new DownloadError('cancelled');
    }
    if (files.length === 0) throw new DownloadError('nothing');
    const landed = await land(platform, current, files);
    if (landed === 0) await mark(platform, id);
    useToastStore
      .getState()
      .show(landed > 0 ? en.downloads.done(landed, host) : en.toasts.alreadyInLibrary);
  } catch (err) {
    const code = codeOf(err);
    await mark(platform, id, code === 'cancelled' ? undefined : 'failed');
    if (code !== 'cancelled') {
      logger.warn(`Getting the files of a link failed (${code})`, err);
      announceFailure(platform, id, host, code);
    }
  } finally {
    remove(id);
    endTurn();
  }
}

export function cancelDownloads(): void {
  const { downloads, remove } = useDownloadStore.getState();
  for (const id of downloads.keys()) remove(id);
}

/** For a link that was just added: a file or a post is fetched by itself. */
export async function getFilesOfNewLink(platform: Platform, id: string): Promise<void> {
  const item = useLibraryStore.getState().items.get(id);
  const url = item?.url ? parseHttpUrl(item.url) : null;
  if (!item || !url || item.deletedAt || !(leadsToFile(url) || isPost(url))) return;
  if (wayToFiles(platform, item)) return getFiles(platform, id);
  const { jdHintShown, openSettingsAt } = useUiStore.getState();
  if (!isPost(url) || !platform.net.jd || jdHintShown || useSettingsStore.getState().offlineMode)
    return;
  useUiStore.setState({ jdHintShown: true });
  useToastStore.getState().show(en.downloads.hint, {
    actionLabel: en.downloads.setUp,
    onAction: () => openSettingsAt('contentNetwork'),
    duration: 15000,
  });
}

/** Downloads that were going on when the app closed. */
export async function resumeDownloads(platform: Platform): Promise<void> {
  const rows = await platform.db.select<DbRow>(
    `SELECT id FROM items WHERE kind = 'link' AND deleted_at IS NULL
       AND json_extract(link_meta, '$.files') = 'wanted'`,
  );
  await Promise.all(rows.map((row) => getFiles(platform, row.id as string)));
}
