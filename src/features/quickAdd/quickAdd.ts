import type { Platform } from '@/platform/types';
import { createCreateNoteCommand } from '@/commands/noteCommands';
import { useHistoryStore } from '@/commands/history';
import { importFiles, type DropPoint } from '@/features/import/importItems';
import { importLinks } from '@/features/import/importLink';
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
  if (platform.window.setQuick) await platform.window.setQuick(open);
  else useQuickAddStore.getState().setOpen(open);
}

/** Links the open space doesn't have yet. Copying the same post twice is easy. */
function newLinks(urls: URL[]): URL[] {
  const { items, placements } = useLibraryStore.getState();
  const have = new Set<string>();
  for (const item of items.values()) {
    if (item.deletedAt || !placements.has(item.id)) continue;
    for (const address of [item.url, item.sourceUrl]) {
      const url = address ? parseHttpUrl(address) : null;
      if (url) have.add(linkKey(url));
    }
  }
  return urls.filter((url) => !have.has(linkKey(url)));
}

export async function quickAddLinks(platform: Platform, urls: URL[], at: DropPoint): Promise<void> {
  const fresh = newLinks(urls);
  if (fresh.length === 0) {
    useToastStore.getState().show(en.quickAdd.haveIt);
    return;
  }
  await importLinks(platform, fresh, at, useSettingsStore.getState().offlineMode);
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

/** What was dropped or pasted. Must be called before anything is awaited: the browser empties a
 * `DataTransfer` after its event. */
export function quickAddData(platform: Platform, data: DataTransfer, at: DropPoint): void {
  const files = [...data.files];
  if (files.length > 0) {
    void importFiles(platform, files, at);
    return;
  }
  const text = (data.getData('text/uri-list') || data.getData('text/plain')).trim();
  const links = linksOnly(text);
  if (links.length > 0) void quickAddLinks(platform, links, at);
  else if (text) void quickAddNote(platform, text, at);
  else void clipboardImage(platform).then((image) => image && importFiles(platform, [image], at));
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
