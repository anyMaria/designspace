import type { Platform } from '@/platform/types';
import { createRow, findByHash } from '@/features/import/importItems';
import { readableFiles } from '@/features/import/readableFiles';
import { detectMediaKind, extensionOf } from '@/lib/fileKinds';
import { logger } from '@/lib/logger';
import { sha256Hex } from '@/lib/sha256';
import { useImportStore } from '@/state/importStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';

/** Files that are put on a page belong to its notebook: they are on no map, in no list and not in
 * the Inbox. A file the owner already has is shown again instead of copied. Returns the items to
 * put on the page. */
export async function addFilesToPage(
  platform: Platform,
  files: File[],
  notebookId: string,
): Promise<string[]> {
  const ids: string[] = [];
  const progress = useImportStore.getState();
  progress.begin(files.length);
  for (const [i, file] of (await readableFiles(files)).entries()) {
    if (useImportStore.getState().cancelRequested) break;
    const kind = detectMediaKind(file.name);
    if (!kind || kind === 'font') {
      useToastStore.getState().show(en.toasts.unsupportedFile(extensionOf(file.name)));
      continue;
    }
    try {
      // The same order as `importFiles`: a phone can't hold a long video in memory to hash it.
      const stored = platform.kind === 'web' ? await platform.media.importFile(file) : null;
      const hash = stored?.hash ?? (await sha256Hex(new Uint8Array(await file.arrayBuffer())));
      const known = await findByHash(platform, hash);
      if (known && !known.deletedAt && useLibraryStore.getState().items.has(known.id)) {
        if (stored) await platform.media.releaseCopy?.(hash);
        ids.push(known.id);
      } else {
        const result = stored ?? (await platform.media.importFile(file));
        const row = { kind, fileName: file.name, ...result };
        ids.push(await createRow(platform, null, row, undefined, notebookId));
      }
    } catch (err) {
      logger.error(`Adding ${file.name} to a page failed`, err);
    }
    progress.progress(i + 1);
  }
  progress.finish();
  return ids;
}
