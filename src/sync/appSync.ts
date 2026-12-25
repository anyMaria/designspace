import type { DbRow, Platform } from '@/platform/types';
import type { ItemKind } from '@/state/types';
import { rowToFontFile } from '@/db/rowMapping';
import { resumeDownloads } from '@/features/downloads/getFiles';
import { enrichNewLink } from '@/features/import/importLink';
import { createRow, planBatchPlacements } from '@/features/import/importItems';
import { thumbArrived } from '@/lib/thumbs';
import { detectMediaKind } from '@/lib/fileKinds';
import { useFontFilesStore } from '@/state/fontFilesStore';
import { useToastStore } from '@/state/toastStore';
import { getIngestQueue } from '@/workers/ingestQueue';
import { getFontIngestQueue } from '@/workers/fontIngestQueue';
import { getPdfIngestQueue } from '@/workers/pdfIngestQueue';
import { getVideoIngestQueue } from '@/workers/videoIngestQueue';
import { en } from '@/i18n/en';
import { useHistoryStore } from '@/commands/history';
import { createCompositeCommand } from '@/commands/composite';
import { switchSpace } from '@/features/boards/switchSpace';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useSettingsStore } from '@/state/settingsStore';
import { isTablet } from '@/web/device';
import { doForClaude, type Added } from './claude';
import { sharedPlaces } from './claudePlaces';
import { SyncEngine } from './engine';
import { gateOf } from './gate';
import { addSentFile, addText } from './inbox';
import { makeLightCopy } from './lightQueue';
import { refreshItems, refreshStores, reloadStores, type Changed } from './refresh';

/** Sync as the app uses it: one engine, wired to the stores and the import queues. */

let engine: SyncEngine | null = null;

export function getSync(platform: Platform): SyncEngine | null {
  if (!platform.sync) return null;
  if (engine) return engine;
  const sync = new SyncEngine(platform, platform.sync, {
    makeLight: makeLightCopy,
    onPickedUp: (hash, ids) => onPickedUp(platform, hash, ids),
    onOrphan: async ({ hash, name, size, type }, relPath) => {
      const plan = await planBatchPlacements(platform, { x: 0, y: 0 }, 1, { background: true });
      const fileName = name ?? relPath.split('/').pop() ?? hash;
      await createRow(
        platform,
        {
          boardId: plan.primaryBoardId,
          boardOnly: plan.boardOnly,
          rect: plan.primaryRects[0],
          z: plan.primaryZStart,
        },
        { kind: detectMediaKind(fileName) ?? 'image', relPath, fileName, hash, size, mime: type },
      );
    },
    onThumbs: (id) => {
      thumbArrived(id);
      return refreshItems(platform, [id]);
    },
    onMerged: (changed, copies) => onMerged(platform, changed, copies),
    onReplaced: () => reloadStores(platform),
    addText: (text) => addText(platform, text),
    addFile: (bytes, name, type) => addSentFile(platform, bytes, name, type),
    doForClaude: async (op) => {
      const did = await doForClaude(platform, op, (file) => sync.api.claudePicture(file));
      if (did) fromClaude.push(did);
    },
    onClaudeDone: () => tellAboutClaude(platform),
    sharedWithClaude: () => {
      const { sharedWithClaude: ids } = useSettingsStore.getState();
      return ids.length === 0
        ? Promise.resolve([])
        : gateOf(platform).steady((db) => sharedPlaces(db, ids));
    },
    now: () => Date.now(),
  });
  engine = sync;
  return sync;
}

let fromClaude: Added[] = [];

/** One message for everything Claude added, however much it was. */
function tellAboutClaude(platform: Platform): void {
  const all = fromClaude;
  fromClaude = [];
  if (all.length === 0) return;
  // A phone shows a board only after its own way of opening it.
  const canShowBoard = platform.kind !== 'web' || isTablet();
  const place = all
    .map((a) => a.place)
    .find((p) => p?.kind === 'page' || (p?.kind === 'board' && canShowBoard));
  const undo = createCompositeCommand(en.claude.undoLabel, all.map((a) => a.undo).reverse());
  useToastStore.getState().show(all.length === 1 ? all[0].message : en.claude.did(all.length), {
    duration: 12_000,
    onAction: () => void useHistoryStore.getState().execute(undo),
    ...(place && {
      secondaryLabel: en.toasts.show,
      onSecondary: () => {
        const ui = usePlaygroundUiStore.getState();
        if (place.kind === 'page') ui.openPage(place.notebookId, place.id);
        else {
          ui.close();
          void switchSpace(platform, place.id);
        }
      },
    }),
  });
}

/** Items whose file has just arrived in the library: prepare the ones the phone hadn't. */
async function onPickedUp(platform: Platform, hash: string, ids: string[]): Promise<void> {
  const rows = await platform.db.select<DbRow>(
    `SELECT id, kind, status, mime, file_path, cover_page FROM items
     WHERE id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  await refreshItems(platform, ids);
  if (rows.some((r) => r.kind === 'font')) {
    const files = await platform.db.select<DbRow>('SELECT * FROM font_files WHERE file_hash = ?', [
      hash,
    ]);
    for (const f of files) useFontFilesStore.getState().upsert(rowToFontFile(f));
  }
  for (const row of rows) {
    if (row.status === 'ok') continue;
    const itemId = String(row.id);
    const relPath = String(row.file_path);
    const mime = String(row.mime ?? '');
    const kind = row.kind as ItemKind;
    if (kind === 'video') getVideoIngestQueue(platform).enqueue([{ itemId, relPath, mime }]);
    else if (kind === 'font') getFontIngestQueue(platform).enqueue([{ itemId }]);
    else if (kind === 'pdf')
      getPdfIngestQueue(platform).enqueue([
        { itemId, relPath, coverPage: (row.cover_page as number | null) ?? undefined },
      ]);
    else getIngestQueue(platform).enqueue([{ itemId, relPath, mime }]);
  }
}

async function onMerged(platform: Platform, changed: Changed, copies: number): Promise<void> {
  await refreshStores(platform, changed);
  if (copies > 0) useToastStore.getState().show(en.sync.keptBoth(copies));
  // A link that was added on a phone: only the PC can go and look at the page.
  const items = [...(changed.get('items') ?? [])];
  if (platform.sync?.role !== 'pc' || !platform.net.enabled() || items.length === 0) return;
  const links = await platform.db.select<DbRow>(
    `SELECT id, url FROM items WHERE kind = 'link' AND status = 'pending' AND url IS NOT NULL
       AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(items)],
  );
  for (const link of links) void enrichNewLink(platform, String(link.id), String(link.url));
  void resumeDownloads(platform);
}

const START_OVER = 'designspace.sync.startOver';

/** Before a backup is put back: phones must then begin again from what was restored, instead of
 * merging the two. */
export function startOverAfterRestore(): void {
  localStorage.setItem(START_OVER, '1');
}

/** Once at startup, after the library is open. */
export async function startSync(platform: Platform): Promise<void> {
  const sync = getSync(platform);
  if (!sync) return;
  if (localStorage.getItem(START_OVER)) {
    await platform.db.execute('UPDATE sync_state SET epoch = NULL');
    localStorage.removeItem(START_OVER);
  }
  if (await platform.sync?.status()) sync.start();
}
