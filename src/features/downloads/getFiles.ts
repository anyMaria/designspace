import type {
  DbRow,
  DownloadedFile,
  JdStatus,
  JDownloaderBackend,
  LinkMeta,
  Platform,
} from '@/platform/types';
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
import { formatBytes } from '@/lib/formatBytes';
import { isTypingTarget } from '@/lib/isTypingTarget';
import {
  convertsByItself,
  hasOneVideo,
  isPost,
  isVideoPage,
  isYouTube,
  leadsToFile,
} from '@/lib/linkKinds';
import { logger } from '@/lib/logger';
import { parseHttpUrl } from '@/lib/urlDetect';
import { useBoardStore } from '@/state/boardStore';
import { useDownloadStore, type DownloadProblem } from '@/state/downloadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { useUiStore } from '@/state/uiStore';
import { en } from '@/i18n/en';

/** Getting the video or pictures behind a link. A link straight to a file is downloaded by the app;
 * a page goes to JDownloader. Meanwhile the link is on the map as usual, and the files take its
 * place when they are there. If it doesn't work out, the link simply stays. */

type Reason = 'nothing' | 'offline' | 'stalled' | 'large' | 'cancelled';
/** `reason` is one of ours; the others are the codes of an `AppError`. */
class DownloadError extends Error {
  readonly reason: Reason;
  /** JDownloader's own words. */
  readonly note?: string;
  constructor(reason: Reason, note?: string | null) {
    super(reason);
    this.reason = reason;
    this.note = note ?? undefined;
  }
}

const POLL_MS = 3000;
/** Nothing yet, or JDownloader keeps what it found waiting. */
const NUDGE_AFTER = 4;
/** Nothing found, or found and not to be had. */
const NOTHING_AFTER = 20;
/** Ten minutes without a byte. Sites make you wait, and JDownloader has a queue of its own. */
const STALLED_AFTER = 200;
const LOST_AFTER = 5;
const TYPING_UP_TO = 120_000;
/** Files the app downloads itself. JDownloader gets every link at once and has its own queue, so
 * one slow site never holds up the others. */
const AT_ONCE = 3;
/** Without being asked, nothing larger than this. */
export const MOST_BY_ITSELF = 500 * 1024 * 1024;

const waiting: (() => void)[] = [];
let running = 0;

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

const isWanted = (id: string): boolean => useDownloadStore.getState().downloads.has(id);

/** How far a job is, at the next round: one question to JDownloader answers for all jobs. */
interface Round {
  jobs: Set<string>;
  answer: Promise<Record<string, JdStatus>>;
}
const rounds = new WeakMap<JDownloaderBackend, Round>();

export async function statusNextRound(
  jd: JDownloaderBackend,
  job: string,
  wait = sleep,
): Promise<JdStatus> {
  let round = rounds.get(jd);
  if (!round) {
    const jobs = new Set<string>();
    const answer = wait(POLL_MS).then(() => {
      rounds.delete(jd);
      return jd.statuses([...jobs]);
    });
    rounds.set(jd, (round = { jobs, answer }));
  }
  round.jobs.add(job);
  return (await round.answer)[job];
}

export interface FromPage {
  files: DownloadedFile[];
  caption: string | null;
}

/** Hands a page to JDownloader and waits for its files. After a restart it finds the job again by
 * its name instead of starting over. */
export async function filesFromPage(
  jd: JDownloaderBackend,
  job: string,
  url: string,
  onProgress: (progress: number | null) => void,
  { most = Infinity, wait = sleep }: { most?: number; wait?: typeof sleep } = {},
): Promise<FromPage> {
  let waited = 0; // rounds in the same state
  let lost = 0;
  let last = '';
  let caption: string | null = null;
  try {
    const before = (await jd.statuses([job]))[job];
    if (before.phase === 'empty' || before.phase === 'searching') await jd.add(job, url);
    for (;;) {
      let status;
      try {
        status = await statusNextRound(jd, job, wait);
        lost = 0;
      } catch (err) {
        if (!isWanted(job)) throw new DownloadError('cancelled');
        if (++lost >= LOST_AFTER) throw err;
        continue;
      }
      if (!isWanted(job)) throw new DownloadError('cancelled');
      const { phase, loaded, total, collecting, note } = status;
      caption = status.caption ?? caption;
      const now = `${phase} ${loaded}`;
      waited = now === last ? waited + 1 : 0;
      last = now;
      // While it reads other pages, more files of this one could still come, but not for long.
      if (phase === 'finished' && (!collecting || waited >= 2))
        return { files: await jd.collect(job), caption };
      if (total > most) throw new DownloadError('large', formatBytes(total));
      onProgress(phase === 'downloading' && total > 0 ? loaded / total : null);
      if (phase === 'offline' && waited >= 2) throw new DownloadError('offline', note);
      if (waited === NUDGE_AFTER) {
        if (phase === 'found') await jd.start(job);
        if (phase === 'empty' || phase === 'searching') await jd.adopt(job, url);
      }
      if ((phase === 'found' || phase === 'empty') && waited >= NOTHING_AFTER)
        throw new DownloadError('nothing', note);
      if (waited >= STALLED_AFTER) throw new DownloadError('stalled', note);
    }
  } finally {
    await jd.forget(job).catch((err: unknown) => logger.warn('Clearing a download failed', err));
  }
}

/** The picture that the author chose for the post says more than some moment of the video. A site's
 * own logo, which every link to it has, says nothing. */
function ownPicture(link: Item): string | null {
  const picture = link.linkMeta?.imageUrl;
  if (!link.coverPath || !picture) return null;
  for (const other of useLibraryStore.getState().items.values())
    if (other.id !== link.id && other.linkMeta?.imageUrl === picture) return null;
  return link.coverPath;
}

/** What the page is there for. The preview picture of a video that could not be had would only take
 * the place of the link and its own preview, so it is let go. */
async function worthHaving(
  platform: Platform,
  url: string,
  files: DownloadedFile[],
): Promise<DownloadedFile[]> {
  const page = parseHttpUrl(url);
  if (!page || !hasOneVideo(page)) return files;
  const isVideo = (file: DownloadedFile): boolean => detectMediaKind(file.name) === 'video';
  const unused = files.filter((f) => !isVideo(f) && !f.duplicateOf).map((f) => f.relPath);
  if (unused.length > 0) await platform.media.purge(unused);
  return files.filter(isVideo);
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

  const only = fresh.length === 1 ? ownPicture(link) : null;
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
          createdAt: link.createdAt,
          coverPath: file.kind === 'video' ? only : null,
        },
      ),
    );
  }
  // Read again: the owner may have written a note or added tags meanwhile.
  const latest = useLibraryStore.getState().items.get(link.id);
  const now = latest ? { ...latest, linkMeta: link.linkMeta } : link;
  await useHistoryStore.getState().execute(createReplaceLinkCommand(platform, now, ids, boardId));
  return ids.length;
}

type FilesMeta = Pick<LinkMeta, 'files' | 'filesProblem' | 'filesAnySize'>;

/** Remembered with the link, so a download goes on after a restart, and every device knows. */
async function mark(platform: Platform, id: string, files: FilesMeta = {}): Promise<void> {
  const item = useLibraryStore.getState().items.get(id);
  if (!item) return;
  const {
    files: _,
    filesProblem: __,
    filesAnySize: ___,
    ...rest
  } = item.linkMeta ?? {
    finalUrl: item.url ?? '',
    title: null,
    description: null,
    siteName: null,
    imageUrl: null,
    faviconUrl: null,
  };
  const linkMeta: LinkMeta = { ...rest, ...files };
  if (JSON.stringify(linkMeta) === JSON.stringify(item.linkMeta)) return;
  useLibraryStore.getState().upsertItem({ ...item, linkMeta });
  await platform.db.execute('UPDATE items SET link_meta = ? WHERE id = ?', [
    JSON.stringify(linkMeta),
    id,
  ]);
}

function problemOf(err: unknown): DownloadProblem {
  if (err instanceof DownloadError) return { code: err.reason, note: err.note };
  const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
  if (code in REASONS) return { code };
  // Never without a reason: it is all there is to find out why, on the link and in the log.
  const words = typeof err === 'object' && err !== null && 'message' in err ? err.message : err;
  return { code: 'unknown', note: String(words) || code || 'No reason given' };
}

const REASONS: Record<string, string> = {
  nothing: en.downloads.nothing,
  offline: en.downloads.offline,
  stalled: en.downloads.stalled,
  jd_unreachable: en.downloads.noAnswer,
  jd_offline: en.downloads.notRunning,
  jd_sign_in: en.downloads.signInAgain,
  too_large: en.downloads.tooLarge,
};

/** YouTube refuses programs now and then ("Sign in to confirm you're not a bot"). JDownloader only
 * writes that in its own log, and here it looks as if there were nothing to get. */
const REFUSED = new Set(['nothing', 'offline', 'stalled']);

/** In plain words, with what JDownloader itself said. */
export function reasonFor({ code, note }: DownloadProblem, address?: string | null): string {
  if (code === 'large') return en.downloads.large(note ?? '');
  const url = address ? parseHttpUrl(address) : null;
  const why =
    url && REFUSED.has(code) && isYouTube(url) ? en.downloads.youtubeRefused : REASONS[code];
  if (!why) return note ? en.downloads.because(note) : en.downloads.unknown;
  return note ? `${why} ${en.downloads.said(note)}` : why;
}

/** How the files of this link can be had, if at all: downloaded by the app, through JDownloader, by
 * the PC when this is a phone, or through JDownloader once it is set up. */
export function wayToFiles(
  platform: Platform,
  item: Item,
): 'direct' | 'page' | 'pc' | 'set-up' | null {
  const url = item.kind === 'link' && item.url ? parseHttpUrl(item.url) : null;
  if (!url) return null;
  if (platform.kind === 'web') return 'pc';
  if (useSettingsStore.getState().offlineMode) return null;
  if (leadsToFile(url)) return platform.net.downloadFile ? 'direct' : null;
  if (!platform.net.jd) return null;
  return useUiStore.getState().jdownloader ? 'page' : 'set-up';
}

/** Nothing is swapped under the owner's hands, unless they left the cursor somewhere. */
async function untilDoneTyping(id: string): Promise<void> {
  const typing = (): boolean => {
    const field = document.activeElement;
    return (
      document.hasFocus() && isTypingTarget(field) && !!field?.closest(`[data-item-id="${id}"]`)
    );
  };
  for (let waited = 0; typing() && waited < TYPING_UP_TO; waited += 500) await sleep(500);
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** `byItself`: nobody asked for this one, so a very large video waits for a yes. */
export async function getFiles(
  platform: Platform,
  id: string,
  { byItself = false } = {},
): Promise<void> {
  const link = useLibraryStore.getState().items.get(id);
  const way = link && wayToFiles(platform, link);
  if (!link?.url || !way || isWanted(id)) return;
  if (way === 'set-up') {
    // Settings are in the full app.
    const { open, setOpen } = useQuickAddStore.getState();
    if (open) {
      setOpen(false);
      await platform.window.setQuick?.(false);
    }
    return useUiStore.getState().openSettingsAt('contentNetwork');
  }
  const wanted: FilesMeta = { files: 'wanted', filesAnySize: !byItself || undefined };
  // The PC sees it with the next sync.
  if (way === 'pc') return mark(platform, id, wanted);
  const { url } = link;
  const { set, remove, fail } = useDownloadStore.getState();
  const host = hostOf(url);
  const progress = (value: number | null): void => {
    if (isWanted(id)) set(id, { host, progress: value });
  };
  const direct = async (): Promise<FromPage> => {
    if (!isWanted(id)) throw new DownloadError('cancelled');
    const file = await platform.net.downloadFile!(id, url, (p) =>
      progress(p.total > 0 ? p.loaded / p.total : null),
    );
    return { files: [file], caption: null };
  };
  set(id, { host, progress: null });
  await mark(platform, id, wanted);
  try {
    const { files: found, caption } =
      way === 'direct'
        ? await inTurn(direct)
        : await filesFromPage(platform.net.jd!, id, url, progress, {
            most: byItself ? MOST_BY_ITSELF : Infinity,
          });
    const files = await worthHaving(platform, url, found);
    await untilDoneTyping(id);
    const current = useLibraryStore.getState().items.get(id);
    // On another device the owner may have chosen meanwhile that it stays a link.
    const kept = current?.linkMeta?.files === 'kept';
    if (!isWanted(id) || !current || current.deletedAt || kept) {
      const unused = files.filter((f) => !f.duplicateOf).map((f) => f.relPath);
      if (unused.length > 0) await platform.media.purge(unused);
      throw new DownloadError('cancelled');
    }
    if (files.length === 0) throw new DownloadError('nothing');
    const landed = await land(platform, withCaption(current, caption), files);
    if (landed === 0) {
      await mark(platform, id);
      useToastStore.getState().show(en.toasts.alreadyInLibrary);
    }
  } catch (err) {
    const problem = problemOf(err);
    if (problem.code === 'cancelled') await mark(platform, id, { files: 'kept' });
    else {
      await mark(platform, id, { files: 'failed', filesProblem: problem });
      logger.warn(`Getting the files of a link failed (${problem.code})`, err);
      const page = parseHttpUrl(url);
      // Many pages just have no video: that shows on the link itself, without a message.
      const isExpected = byItself && problem.code === 'nothing' && page && !isPost(page);
      if (!isExpected) fail(id, problem);
    }
  } finally {
    remove(id);
  }
}

/** The author's words are often left out of what a page tells visitors. */
function withCaption(link: Item, caption: string | null): Item {
  if (!caption || !link.linkMeta || (link.linkMeta.description?.length ?? 0) >= caption.length)
    return link;
  return { ...link, linkMeta: { ...link.linkMeta, description: caption } };
}

export function getAllFiles(platform: Platform, ids: string[]): void {
  for (const id of ids) void getFiles(platform, id);
}

/** The owner wants these to stay links: they are no longer marked as unfinished, offered or tried.
 * They can still be converted later. */
export async function keepAsLinks(platform: Platform, ids: string[]): Promise<void> {
  const { items } = useLibraryStore.getState();
  const before = ids.map((id): [string, FilesMeta] => {
    const { files, filesProblem, filesAnySize } = items.get(id)?.linkMeta ?? {};
    return [id, files ? { files, filesProblem, filesAnySize } : {}];
  });
  await useHistoryStore.getState().execute({
    label: en.downloads.keep(ids.length),
    do: async () => {
      for (const id of ids) await mark(platform, id, { files: 'kept' });
      useDownloadStore.getState().settle(ids);
    },
    undo: async () => {
      for (const [id, files] of before) await mark(platform, id, files);
    },
  });
}

/** Whoever stops it wants the link. On a phone the PC then leaves it alone. */
export function cancelDownload(platform: Platform, id: string): void {
  if (platform.kind === 'web') void mark(platform, id, { files: 'kept' });
  else useDownloadStore.getState().remove(id);
}

/** For a link that was just added: what the owner chose in Settings is fetched by itself, and for the
 * others the app asks. */
export async function getFilesOfNewLink(platform: Platform, id: string): Promise<void> {
  const item = useLibraryStore.getState().items.get(id);
  const url = item?.url ? parseHttpUrl(item.url) : null;
  if (!item || !url || item.deletedAt) return;
  const way = wayToFiles(platform, item);
  if (item.linkMeta?.files === 'kept') return; // on a phone, like the next one
  const asked = item.linkMeta?.files === 'wanted';
  const byItself = convertsByItself(url, useSettingsStore.getState().convertLinks);
  if ((way === 'direct' || way === 'page') && (asked || byItself))
    return getFiles(platform, id, { byItself: !asked });
  // Any other page keeps its button in Details: asking about every article would only be in the way.
  if (way === 'direct' || way === 'page') {
    if (way === 'direct' || isVideoPage(url)) useDownloadStore.getState().offer([id]);
    return;
  }
  const { jdHintShown, openSettingsAt } = useUiStore.getState();
  if (way !== 'set-up' || !isPost(url) || jdHintShown) return;
  useUiStore.setState({ jdHintShown: true });
  useToastStore.getState().show(en.downloads.hint, {
    actionLabel: en.downloads.setUp,
    onAction: () => openSettingsAt('contentNetwork'),
    duration: 15000,
  });
}

/** Downloads that were going on when the app closed, and what was asked for on a phone. */
export async function resumeDownloads(platform: Platform): Promise<void> {
  if (platform.kind === 'web') return;
  const rows = await platform.db.select<DbRow>(
    `SELECT id, json_extract(link_meta, '$.filesAnySize') AS any_size FROM items
     WHERE kind = 'link' AND deleted_at IS NULL AND status <> 'pending'
       AND json_extract(link_meta, '$.files') = 'wanted'`,
  );
  const ready = rows.filter((row) => {
    const item = useLibraryStore.getState().items.get(row.id as string);
    const way = item && wayToFiles(platform, item);
    return way === 'direct' || way === 'page';
  });
  await Promise.all(
    ready.map((row) => getFiles(platform, row.id as string, { byItself: !row.any_size })),
  );
}

const LOOK_AGAIN_MS = 2 * 60_000;
/** JDownloader was closed or out of reach, or never asked: that says nothing about the link. From
 * v0.26.0 to v0.29.0 the app blocked its own question to JDownloader, which left links with an
 * `unknown` without a reason. Since then there is always one, so these are tried again only once. */
function wasNotAsked({ files, filesProblem }: LinkMeta): boolean {
  if (files !== 'failed' || !filesProblem) return false;
  const { code, note } = filesProblem;
  return code === 'jd_offline' || code === 'jd_unreachable' || (code === 'unknown' && !note);
}

/** Tries the links again that failed only because JDownloader was not asked, once it is there. */
export async function tryWhatWaited(platform: Platform): Promise<void> {
  const { jd } = platform.net;
  if (!jd) return;
  const { downloads } = useDownloadStore.getState();
  const waited = [...useLibraryStore.getState().items.values()].filter(
    (item) =>
      !item.deletedAt &&
      !!item.linkMeta &&
      wasNotAsked(item.linkMeta) &&
      !downloads.has(item.id) &&
      wayToFiles(platform, item) === 'page',
  );
  if (waited.length === 0) return;
  const account = await jd.refresh().catch(() => null);
  if (!account?.device) return;
  await Promise.all(waited.map((item) => getFiles(platform, item.id, { byItself: true })));
}

/** While the app is open, JDownloader may be started at any moment. */
export function keepTryingWhatWaited(platform: Platform): void {
  if (!platform.net.jd) return;
  void tryWhatWaited(platform);
  window.setInterval(() => void tryWhatWaited(platform), LOOK_AGAIN_MS);
}

/** Links to videos and posts that are still links and not being converted. */
export function stillLinks(platform: Platform, items: Iterable<Item>): string[] {
  const { downloads } = useDownloadStore.getState();
  return [...items]
    .filter((item) => {
      const url = item.url ? parseHttpUrl(item.url) : null;
      return (
        !item.deletedAt &&
        !!url &&
        isVideoPage(url) &&
        !downloads.has(item.id) &&
        item.linkMeta?.files !== 'wanted' &&
        item.linkMeta?.files !== 'kept' &&
        wayToFiles(platform, item) === 'page'
      );
    })
    .map((item) => item.id);
}

/** Links from before JDownloader was there, or that nobody tried: offered once on this computer. */
export function offerOldLinks(platform: Platform): void {
  const { jdownloader, jdOldOffered } = useUiStore.getState();
  if (!jdownloader || jdOldOffered) return;
  useUiStore.setState({ jdOldOffered: true });
  const { items } = useLibraryStore.getState();
  useDownloadStore.getState().offer(stillLinks(platform, items.values()));
}
