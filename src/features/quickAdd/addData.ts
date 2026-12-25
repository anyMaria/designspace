import type { Platform } from '@/platform/types';
import { createCreateNoteCommand } from '@/commands/noteCommands';
import { useHistoryStore } from '@/commands/history';
import { importFiles, type DropPoint } from '@/features/import/importItems';
import { readableFiles } from '@/features/import/readableFiles';
import { importLinks } from '@/features/import/importLink';
import { createAddPartsCommand } from '@/commands/seriesCommands';
import { openSeriesId } from '@/features/series/openSeries';
import { linkKey, linksOnly } from '@/lib/linkKinds';
import { parseHttpUrl } from '@/lib/urlDetect';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';

/** Quick add (docs/PATCH_4_PLAN.md, part 1): the app as a small window beside the browser. */

export async function setQuickAdd(platform: Platform, open: boolean): Promise<void> {
  // The window first when it grows, so the full app never shows squeezed; its answer
  // (`onQuickChange`) opens or closes the screen on the PC.
  const { wide, setOpen } = useQuickAddStore.getState();
  if (platform.window.setQuick && !(wide && !open)) await platform.window.setQuick(open);
  else setOpen(open);
}

/** From the small window to the whole app, still adding, and back. */
export async function setQuickWide(platform: Platform, wide: boolean): Promise<void> {
  useQuickAddStore.getState().setWide(wide); // first: the window's answer must not close Quick add
  await platform.window.setQuick?.(!wide);
}

/** What the window did, also after the keyboard shortcut. */
export function onQuickWindow(small: boolean): void {
  const { wide, setOpen, setWide } = useQuickAddStore.getState();
  if (small) {
    setWide(false);
    setOpen(true);
  } else if (!wide) setOpen(false);
}

/** The links the open space doesn't have yet, and the items of the ones it has. Copying the same
 * post twice is easy. */
function sortLinks(urls: URL[]): { fresh: URL[]; known: string[] } {
  const { items, placements } = useLibraryStore.getState();
  const have = new Map<string, string>();
  for (const item of items.values()) {
    if (item.deletedAt || !placements.has(item.id)) continue;
    for (const address of [item.url, item.sourceUrl]) {
      const url = address ? parseHttpUrl(address) : null;
      if (url) have.set(linkKey(url), item.id);
    }
  }
  return {
    fresh: urls.filter((url) => !have.has(linkKey(url))),
    known: urls.flatMap((url) => have.get(linkKey(url)) ?? []),
  };
}

export async function quickAddLinks(platform: Platform, urls: URL[], at: DropPoint): Promise<void> {
  const { fresh, known } = sortLinks(urls);
  const seriesId = openSeriesId();
  const { items } = useLibraryStore.getState();
  const toSeries = seriesId ? known.filter((id) => !items.get(id)?.partId) : [];
  if (seriesId && toSeries.length > 0)
    await useHistoryStore.getState().execute(
      createAddPartsCommand(
        platform,
        seriesId,
        toSeries.map((id) => [id]),
      ),
    );
  if (fresh.length > 0)
    await importLinks(platform, fresh, at, useSettingsStore.getState().offlineMode);
  else if (toSeries.length === 0) useToastStore.getState().show(en.quickAdd.haveIt);
}

export async function quickAddNote(platform: Platform, text: string, at: DropPoint): Promise<void> {
  const { currentBoardId, boards } = useBoardStore.getState();
  if (!currentBoardId) return;
  const isLibrary = boards.get(currentBoardId)?.kind === 'library';
  const { command } = createCreateNoteCommand(
    platform,
    currentBoardId,
    isLibrary,
    at.x,
    at.y,
    text,
    'cream',
  );
  await useHistoryStore.getState().execute(command);
}

async function clipboardImage(platform: Platform): Promise<File | null> {
  const bytes = await platform.clipboard.readImage();
  return bytes
    ? new File([bytes.slice()], `pasted-${Date.now()}.png`, { type: 'image/png' })
    : null;
}

/** What was dropped or pasted: files, links, or a picture. Text goes to `onText`. Must be called
 * before anything is awaited: the browser empties a `DataTransfer` after its event. */
export function addDropped(
  platform: Platform,
  data: DataTransfer,
  at: DropPoint,
  onText?: (text: string) => void,
): void {
  const files = [...data.files];
  if (files.length > 0) {
    void readableFiles(files).then((ready) => importFiles(platform, ready, at));
    return;
  }
  const text = (data.getData('text/uri-list') || data.getData('text/plain')).trim();
  const links = linksOnly(text);
  if (links.length > 0) void quickAddLinks(platform, links, at);
  else if (text) onText?.(text);
  else void clipboardImage(platform).then((image) => image && importFiles(platform, [image], at));
}

/** In Quick add, text becomes a note. */
export function quickAddData(platform: Platform, data: DataTransfer, at: DropPoint): void {
  addDropped(platform, data, at, (text) => void quickAddNote(platform, text, at));
}

/** Adds what is on the clipboard while collecting: links and pictures only. Any other text, such
 * as a password, is left alone. */
export async function collectClipboard(platform: Platform, at: DropPoint): Promise<void> {
  const text = (await platform.clipboard.readText())?.trim() ?? '';
  const links = linksOnly(text);
  if (links.length > 0) return quickAddLinks(platform, links, at);
  if (text) return;
  const image = await clipboardImage(platform);
  if (image) await importFiles(platform, [image], at);
}
