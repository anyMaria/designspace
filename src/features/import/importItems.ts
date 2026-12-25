import type { DbRow, DbStatement, Platform } from '@/platform/types';
import type { Item, Placement } from '@/state/types';
import { POSTER_IS_PICTURE } from '@/lib/videoFrame';
import { useLibraryStore } from '@/state/libraryStore';
import { useBoardStore } from '@/state/boardStore';
import { useImportStore } from '@/state/importStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { useToastStore } from '@/state/toastStore';
import { useHistoryStore } from '@/commands/history';
import { createCompositeCommand } from '@/commands/composite';
import { createAddPartsCommand } from '@/commands/seriesCommands';
import { nextSpotInOpenSeries, openSeriesId } from '@/features/series/openSeries';
import { createAddToBoardCommand } from '@/commands/boardCommands';
import { createAddToLibraryCommand } from '@/commands/boardScopeCommands';
import { createAddItemsCommand, createRestoreItemCommand } from '@/commands/itemCommands';
import { isInLibrary } from '@/lib/boardScope';
import { PLACEHOLDER_SIZE } from './fitPlacements';
import { getIngestQueue } from '@/workers/ingestQueue';
import { getVideoIngestQueue } from '@/workers/videoIngestQueue';
import { getPdfIngestQueue } from '@/workers/pdfIngestQueue';
import { getFontIngestQueue } from '@/workers/fontIngestQueue';
import { findFreeSpot, justifiedRows } from '@/lib/packing';
import { rectsIntersect, unionRects, type Rect } from '@/lib/geometry';
import { extensionOf, detectMediaKind } from '@/lib/fileKinds';
import { newId } from '@/lib/ids';
import { en } from '@/i18n/en';
import { parseFont, readMeta, type FontMeta } from '@/lib/fontRender';
import { familyKey } from '@/lib/fontFamily';
import { useFontFilesStore } from '@/state/fontFilesStore';
import {
  createAddFontFilesCommand,
  insertFontFileStatement,
  makeFontFile,
  sortNewFontFiles,
  type NewFontFile,
} from '@/commands/fontCommands';
import { groupFontImports } from './groupFontImports';
import { logger } from '@/lib/logger';

/** Import entry points (§2.3): Files…/Folder… (Tauri paths), drag-and-drop and paste (File
 * objects on both platforms). Both converge here: dedupe, copy the bytes in, write the item +
 * placement rows, enqueue ingest, and land the batch as one selected, one-undo-step addition.
 *
 * New items belong to the space that is open: what is added on a board stays on that board
 * (`origin_board_id`), and "Add to Library" on its right-click menu brings it into the library.
 * Until v0.21.0 it also landed on the Library map, which the owner reported as a bug. */

const LIBRARY_BOARD_KIND = 'library';

export interface DropPoint {
  x: number;
  y: number;
}

export type FlyTo = (rect: Rect) => void;

export function makeIsOccupied(existing: Rect[]): (rect: Rect) => boolean {
  return (rect) => existing.some((p) => rectsIntersect(rect, p));
}

export function currentPlacementSnapshot(): {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}[] {
  return [...useLibraryStore.getState().placements.values()].map((p) => ({
    x: p.x,
    y: p.y,
    w: p.w,
    h: p.h,
    z: p.z,
  }));
}

/** The centre of a free spot of `size` as near as possible to `from`, so notes, swatches and frames
 * added from the + menu don't pile up at the viewport centre (Patch 1 · B7). */
export function freeCentreFor(
  from: { x: number; y: number },
  size: { w: number; h: number },
): { x: number; y: number } {
  const topLeft = findFreeSpot(from, size, makeIsOccupied(currentPlacementSnapshot()));
  return { x: topLeft.x + size.w / 2, y: topLeft.y + size.h / 2 };
}

function nextZ(existing: { z: number }[]): number {
  let max = -1;
  for (const p of existing) max = Math.max(max, p.z);
  return max + 1;
}

/** One-off fetch of a board's placement rows, bypassing the live store — needed for the Library
 * board's occupancy/z-order while a different board is the one currently loaded into it. */
export async function fetchPlacementSnapshot(
  platform: Platform,
  boardId: string,
): Promise<{ x: number; y: number; w: number; h: number; z: number }[]> {
  const rows = await platform.db.select<DbRow>(
    'SELECT x, y, w, h, z FROM placements WHERE board_id = ?',
    [boardId],
  );
  return rows.map((r) => ({
    x: r.x as number,
    y: r.y as number,
    w: r.w as number,
    h: r.h as number,
    z: r.z as number,
  }));
}

/** How a batch is laid out (Patch 2 · G1): `aspects` are the items' real proportions in input
 * order (default square), `rowHeight` the target row height, and `anchor` says whether the drop
 * point is the centre of the batch (default) or where its top-left corner should go. */
export interface BatchLayoutOptions {
  aspects?: number[];
  rowHeight?: number;
  anchor?: 'centre' | 'topLeft';
  /** Arrived by itself (from a phone): onto the Library map whatever is open, without touching the
   * selection or the undo steps. */
  background?: boolean;
}

export interface BatchPlacementPlan {
  primaryBoardId: string;
  primaryRects: Rect[];
  primaryZStart: number;
  /** A board is open: what is added stays on it. */
  boardOnly: boolean;
}

/** Resolves where a batch of `count` new items lands: on the space that is open, or on the Library
 * map for what arrives by itself. */
export async function planBatchPlacements(
  platform: Platform,
  dropPoint: DropPoint,
  count: number,
  opts?: BatchLayoutOptions,
): Promise<BatchPlacementPlan> {
  const libraryBoardId = await findLibraryBoardId(platform);
  const currentBoardId = useBoardStore.getState().currentBoardId;
  const onBoard = !!currentBoardId && currentBoardId !== libraryBoardId;
  const primaryBoardId = onBoard && !opts?.background ? currentBoardId : libraryBoardId;

  const currentSnapshot =
    onBoard && opts?.background
      ? await fetchPlacementSnapshot(platform, libraryBoardId)
      : currentPlacementSnapshot();
  const primaryRects = placeBatch(
    (opts?.background ? null : nextSpotInOpenSeries()) ?? dropPoint,
    count,
    currentSnapshot,
    opts,
  );
  const primaryZStart = nextZ(currentSnapshot);

  return {
    primaryBoardId,
    primaryRects,
    primaryZStart,
    boardOnly: primaryBoardId !== libraryBoardId,
  };
}

/** Placement rects for a batch, in input order — a single item lands where dropped (or the
 * nearest free spot); several land as a justified-row grid anchored near the drop point (§2.3). */
export function placeBatch(
  dropPoint: DropPoint,
  count: number,
  occupied: Rect[],
  opts?: BatchLayoutOptions,
): Rect[] {
  if (count === 0) return [];
  const isOccupied = makeIsOccupied(occupied);
  const hasAspects = !!opts?.aspects && opts.aspects.length > 0;
  if (count === 1 && !hasAspects) {
    const pos = findFreeSpot(dropPoint, { w: PLACEHOLDER_SIZE, h: PLACEHOLDER_SIZE }, isOccupied);
    return [{ x: pos.x, y: pos.y, w: PLACEHOLDER_SIZE, h: PLACEHOLDER_SIZE }];
  }
  const ids = Array.from({ length: count }, (_, i) => String(i));
  const rows = justifiedRows(
    ids.map((id, i) => ({ id, aspect: opts?.aspects?.[i] ?? 1 })),
    { x: 0, y: 0 },
    { rowHeight: opts?.rowHeight ?? PLACEHOLDER_SIZE },
  );
  const bounds = unionRects(rows) ?? { x: 0, y: 0, w: PLACEHOLDER_SIZE, h: PLACEHOLDER_SIZE };
  // `findFreeSpot` aims at a centre; for a top-left anchor aim at the centre of the batch.
  const target =
    opts?.anchor === 'topLeft'
      ? { x: dropPoint.x + bounds.w / 2, y: dropPoint.y + bounds.h / 2 }
      : dropPoint;
  const anchor = findFreeSpot(target, { w: bounds.w, h: bounds.h }, isOccupied);
  const dx = anchor.x - bounds.x;
  const dy = anchor.y - bounds.y;
  return rows.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h }));
}

export async function findByHash(
  platform: Platform,
  hash: string,
): Promise<{ id: string; deletedAt: string | null } | null> {
  // A font family keeps its extra files in `font_files`, so look there too (Patch 2 · F3).
  const rows = await platform.db.select<DbRow>(
    `SELECT id, deleted_at FROM (
       SELECT id, deleted_at, created_at FROM items WHERE file_hash = ?1
       UNION ALL
       SELECT ff.item_id, i.deleted_at, ff.created_at
         FROM font_files ff JOIN items i ON i.id = ff.item_id
        WHERE ff.file_hash = ?1 AND ff.deleted_at IS NULL
     ) ORDER BY deleted_at IS NULL DESC, created_at DESC LIMIT 1`,
    [hash],
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id as string, deletedAt: row.deleted_at as string | null };
}

/** The space that is open doesn't show an item the owner already has: it is only in the library, or
 * only on another board. Adding it again puts it here too. */
async function bringHere(platform: Platform, id: string, at: DropPoint): Promise<boolean> {
  const { items, placements } = useLibraryStore.getState();
  const item = items.get(id);
  if (!item || item.deletedAt || placements.has(id)) return false;
  const libraryId = await findLibraryBoardId(platform);
  const boardId = useBoardStore.getState().currentBoardId ?? libraryId;
  if (boardId === libraryId && isInLibrary(item)) return false;
  const command =
    boardId === libraryId
      ? await createAddToLibraryCommand(platform, libraryId, [id], at)
      : createAddToBoardCommand(platform, boardId, id, at);
  await useHistoryStore.getState().execute(command);
  return useLibraryStore.getState().placements.has(id);
}

export async function announceDuplicate(
  platform: Platform,
  id: string,
  deletedAt: string | null,
  at: DropPoint,
  flyTo?: FlyTo,
): Promise<void> {
  if (await bringHere(platform, id, at)) {
    useLibraryStore.getState().setSelection([id]);
    useToastStore.getState().show(en.boards.alreadyHadIt);
    return;
  }
  if (deletedAt) {
    useToastStore.getState().show(en.toasts.alreadyInLibrary, {
      actionLabel: en.toasts.restore,
      onAction: () =>
        void useHistoryStore.getState().execute(createRestoreItemCommand(platform, id)),
    });
    return;
  }
  useToastStore.getState().show(en.toasts.alreadyInLibrary, {
    actionLabel: en.toasts.show,
    onAction: () => {
      useLibraryStore.getState().setSelection([id]);
      const p = useLibraryStore.getState().placements.get(id);
      if (p) flyTo?.({ x: p.x, y: p.y, w: p.w, h: p.h });
    },
  });
}

async function findLibraryBoardId(platform: Platform): Promise<string> {
  const existing = useLibraryStore.getState().libraryBoardId;
  if (existing) return existing;
  const [row] = await platform.db.select<DbRow>('SELECT id FROM boards WHERE kind = ? LIMIT 1', [
    LIBRARY_BOARD_KIND,
  ]);
  return row.id as string;
}

export interface NewRow {
  kind: 'image' | 'video' | 'pdf' | 'font';
  relPath: string;
  fileName: string;
  hash: string;
  size: number;
  mime: string;
  /** What takes the place of something else is as old as that was. */
  createdAt?: string;
  /** A picture to use as the video's thumbnail, by its path in the library folder. */
  coverPath?: string | null;
}

export interface PlacementTarget {
  boardId: string;
  /** The item is on this board only, not in the library. */
  boardOnly: boolean;
  rect: Rect;
  z: number;
}

/** A new font family: its card title, the key that finds it again, and all its files (the main
 * file, the one on the item row, is first). */
export interface NewFontFamily {
  title: string;
  key: string;
  files: NewFontFile[];
}

function showPlacement(primary: PlacementTarget, itemId: string, addedAt: string): void {
  const placement: Placement = {
    boardId: primary.boardId,
    itemId,
    x: primary.rect.x,
    y: primary.rect.y,
    w: primary.rect.w,
    h: primary.rect.h,
    z: primary.z,
    frameId: null,
    cropX: null,
    cropY: null,
    parentId: null,
    addedAt,
  };
  // Something that arrived from a phone may belong to a space that isn't open.
  if (primary.boardId === (useBoardStore.getState().currentBoardId ?? primary.boardId))
    useLibraryStore.getState().upsertPlacement(placement);
}

export async function createRow(
  platform: Platform,
  /** Null for what is only on a page of a notebook: it is on no map. */
  primary: PlacementTarget | null,
  row: NewRow,
  family?: NewFontFamily,
  notebookId: string | null = null,
): Promise<string> {
  const id = newId();
  const now = new Date().toISOString();
  const createdAt = row.createdAt ?? now;
  const title = family?.title ?? row.fileName.replace(/\.[^.]+$/, '');
  const originBoardId = primary?.boardOnly ? primary.boardId : null;
  const fontFiles =
    row.kind === 'font'
      ? sortNewFontFiles(
          family?.files ?? [
            {
              filePath: row.relPath,
              fileName: row.fileName,
              fileHash: row.hash,
              fileSize: row.size,
              mime: row.mime,
              meta: null,
            },
          ],
        ).map((f, i) => makeFontFile(id, f, i, now))
      : [];
  const metaByPath = new Map((family?.files ?? []).map((f) => [f.filePath, f.meta]));

  const statements: DbStatement[] = [
    {
      sql: `INSERT INTO items
        (id, kind, title, file_path, file_name, file_hash, file_size, mime, status, derived_v, created_at, updated_at, origin_board_id, notebook_id, cover_path, poster_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        row.kind,
        title,
        row.relPath,
        row.fileName,
        row.hash,
        row.size,
        row.mime,
        createdAt,
        now,
        originBoardId,
        notebookId,
        row.coverPath ?? null,
        row.coverPath ? POSTER_IS_PICTURE : null,
      ],
    },
  ];
  if (primary)
    statements.push({
      sql: `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        primary.boardId,
        id,
        primary.rect.x,
        primary.rect.y,
        primary.rect.w,
        primary.rect.h,
        primary.z,
        now,
      ],
    });
  if (row.kind === 'font') {
    statements.push({
      sql: 'UPDATE items SET font_family_key = ? WHERE id = ?',
      params: [family?.key ?? null, id],
    });
    for (const f of fontFiles)
      statements.push(insertFontFileStatement(f, metaByPath.get(f.filePath) ?? null));
  }
  await platform.db.batch(statements);
  for (const f of fontFiles) useFontFilesStore.getState().upsert(f);

  const item: Item = {
    id,
    kind: row.kind,
    title,
    filePath: row.relPath,
    fileName: row.fileName,
    fileHash: row.hash,
    fileSize: row.size,
    mime: row.mime,
    width: null,
    height: null,
    artist: null,
    sourceUrl: null,
    why: null,
    palette: null,
    colorFamilies: null,
    phash: null,
    favorite: false,
    sortedAt: null,
    viewedAt: null,
    status: 'pending',
    derivedV: 0,
    coverPath: row.coverPath ?? null,
    posterMs: row.coverPath ? POSTER_IS_PICTURE : null,
    createdAt,
    updatedAt: now,
    deletedAt: null,
    originBoardId,
    notebookId,
    fontFamilyKey: row.kind === 'font' ? (family?.key ?? null) : null,
  };
  useLibraryStore.getState().upsertItem(item);
  if (primary) showPlacement(primary, id, now);
  if (row.kind === 'video') {
    getVideoIngestQueue(platform).enqueue([{ itemId: id, relPath: row.relPath, mime: row.mime }]);
  } else if (row.kind === 'pdf') {
    getPdfIngestQueue(platform).enqueue([{ itemId: id, relPath: row.relPath }]);
  } else if (row.kind === 'font') {
    getFontIngestQueue(platform).enqueue([{ itemId: id }]);
  } else {
    getIngestQueue(platform).enqueue([{ itemId: id, relPath: row.relPath, mime: row.mime }]);
  }
  return id;
}

export async function finishBatch(platform: Platform, addedIds: string[]): Promise<void> {
  useImportStore.getState().finish();
  if (addedIds.length === 0) return;
  useLibraryStore.getState().setSelection(addedIds);
  const add = createAddItemsCommand(platform, addedIds);
  const seriesId = openSeriesId();
  await useHistoryStore.getState().execute(
    seriesId
      ? createCompositeCommand(add.label, [
          add,
          createAddPartsCommand(
            platform,
            seriesId,
            addedIds.map((id) => [id]),
          ),
        ])
      : add,
  );
  if (useQuickAddStore.getState().open) return; // it lists what was added
  useToastStore
    .getState()
    .show(addedIds.length > 1 ? en.toasts.addedMany(addedIds.length) : en.toasts.addedOne);
}

/** A font file copied in during this batch, waiting to be grouped into families. */
interface CopiedFont {
  index: number;
  fileName: string;
  relPath: string;
  hash: string;
  size: number;
  mime: string;
  /** The bytes, when the import already has them (drop/paste); else fetched from the library. */
  bytes?: ArrayBuffer;
}

async function readFontMeta(platform: Platform, f: CopiedFont): Promise<FontMeta | null> {
  try {
    const bytes =
      f.bytes ?? (await (await fetch(platform.media.originalUrl(f.relPath))).arrayBuffer());
    return readMeta(parseFont(bytes));
  } catch (err) {
    logger.warn(`Could not read the font ${f.fileName}`, err);
    return null;
  }
}

async function existingFamilies(platform: Platform): Promise<Map<string, string>> {
  const rows = await platform.db.select<DbRow>(
    `SELECT id, font_family_key FROM items
     WHERE kind = 'font' AND deleted_at IS NULL AND font_collection IS NULL
       AND font_family_key IS NOT NULL ORDER BY created_at DESC`,
  );
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.font_family_key as string, r.id as string);
  return map;
}

/** Groups the fonts of one import into families (Patch 2 · F3): a new family is one card (the first
 * file of the group is its main file), and files of a family that already exists are added to it
 * with a command after the batch lands. Returns the new card ids and the pending additions. */
async function createFontFamilies(
  platform: Platform,
  fonts: CopiedFont[],
  targetFor: (index: number) => PlacementTarget,
): Promise<{ addedIds: string[]; additions: Map<string, NewFontFile[]> }> {
  const metas = await Promise.all(fonts.map((f) => readFontMeta(platform, f)));
  const newFile = (f: CopiedFont, meta: FontMeta | null): NewFontFile => ({
    filePath: f.relPath,
    fileName: f.fileName,
    fileHash: f.hash,
    fileSize: f.size,
    mime: f.mime,
    meta,
  });
  const placements = groupFontImports(
    fonts.map((f, k) => ({
      index: f.index,
      key: metas[k] ? familyKey(metas[k]) : '',
      vendorId: metas[k]?.vendorId ?? null,
    })),
    await existingFamilies(platform),
  );

  const groups = new Map<number, number[]>();
  const additions = new Map<string, NewFontFile[]>();
  placements.forEach((p, k) => {
    if (p.kind === 'existing') {
      const list = additions.get(p.itemId) ?? [];
      list.push(newFile(fonts[k], metas[k]));
      additions.set(p.itemId, list);
    } else {
      groups.set(p.groupIndex, [...(groups.get(p.groupIndex) ?? []), k]);
    }
  });

  const addedIds: string[] = [];
  for (const members of groups.values()) {
    const main = fonts[members[0]];
    const mainMeta = metas[members[0]];
    const id = await createRow(
      platform,
      targetFor(main.index),
      {
        kind: 'font',
        relPath: main.relPath,
        fileName: main.fileName,
        hash: main.hash,
        size: main.size,
        mime: main.mime,
      },
      {
        title: mainMeta?.family ?? main.fileName.replace(/\.[^.]+$/, ''),
        key: mainMeta ? familyKey(mainMeta) : '',
        files: members.map((k) => newFile(fonts[k], metas[k])),
      },
    );
    addedIds.push(id);
  }
  return { addedIds, additions };
}

/** After the batch: fonts of an existing family are added as styles (one undo step each). */
async function addFontsToFamilies(
  platform: Platform,
  additions: Map<string, NewFontFile[]>,
  at: DropPoint,
  background = false,
): Promise<void> {
  for (const [itemId, files] of additions) {
    if (!background) await bringHere(platform, itemId, at);
    await useHistoryStore.getState().execute(createAddFontFilesCommand(platform, itemId, files));
    const name = useLibraryStore.getState().items.get(itemId)?.title ?? '';
    useToastStore.getState().show(en.toasts.addedStyles(files.length, name));
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Drag-and-drop, paste, and the browser dev build's Files…/Folder… (no native path dialogs —
 * `<input type="file">` gives File objects, not paths). Hashes client-side first so a known
 * duplicate never gets copied at all, on either platform. */
export async function importFiles(
  platform: Platform,
  files: File[],
  dropPoint: DropPoint,
  flyTo?: FlyTo,
  layout?: BatchLayoutOptions,
): Promise<void> {
  const supported = files.filter((f) => detectMediaKind(f.name) !== null);
  for (const f of files) {
    if (detectMediaKind(f.name) === null) {
      useToastStore.getState().show(en.toasts.unsupportedFile(extensionOf(f.name)));
    }
  }
  if (supported.length === 0) return;

  const plan = await planBatchPlacements(platform, dropPoint, supported.length, layout);
  const store = useImportStore.getState();
  store.begin(supported.length);

  let z = plan.primaryZStart;
  const addedIds: string[] = [];
  const fonts: CopiedFont[] = [];
  const seenFontHashes = new Set<string>();
  const targetFor = (index: number): PlacementTarget => ({
    boardId: plan.primaryBoardId,
    boardOnly: plan.boardOnly,
    rect: plan.primaryRects[index],
    z: z++,
  });

  for (let i = 0; i < supported.length; i++) {
    if (useImportStore.getState().cancelRequested) break;
    const file = supported[i];
    try {
      // The web app stores while it hashes: a phone can't hold a long video in memory.
      const stored = platform.kind === 'web' ? await platform.media.importFile(file) : null;
      const bytes = stored ? null : new Uint8Array(await file.arrayBuffer());
      const hash = stored?.hash ?? (await sha256Hex(bytes ?? new Uint8Array()));
      const dup = await findByHash(platform, hash);
      if (dup) {
        if (stored) await platform.media.releaseCopy?.(hash);
        if (!layout?.background) {
          await announceDuplicate(platform, dup.id, dup.deletedAt, dropPoint, flyTo);
        }
      } else if (seenFontHashes.has(hash)) {
        // The same font twice in one batch: the first is enough.
      } else {
        const result = stored ?? (await platform.media.importFile(file));
        const kind = detectMediaKind(file.name) ?? 'image';
        if (kind === 'font') {
          seenFontHashes.add(hash);
          fonts.push({
            index: i,
            fileName: file.name,
            relPath: result.relPath,
            hash: result.hash,
            size: result.size,
            mime: result.mime,
            bytes: bytes?.slice().buffer,
          });
        } else {
          const id = await createRow(platform, targetFor(i), {
            kind,
            relPath: result.relPath,
            fileName: file.name,
            hash: result.hash,
            size: result.size,
            mime: result.mime,
          });
          addedIds.push(id);
        }
      }
    } catch (err) {
      logger.error(`Import failed for ${file.name}`, err);
    }
    useImportStore.getState().progress(i + 1);
  }

  let additions = new Map<string, NewFontFile[]>();
  if (fonts.length > 0) {
    try {
      const made = await createFontFamilies(platform, fonts, targetFor);
      addedIds.push(...made.addedIds);
      additions = made.additions;
    } catch (err) {
      logger.error('Importing fonts failed', err);
    }
  }

  if (layout?.background) useImportStore.getState().finish();
  else await finishBatch(platform, addedIds);
  await addFontsToFamilies(platform, additions, dropPoint, layout?.background);
}

/** Files…/Folder… on Tauri: the native dialog only returns paths, and Rust already hashes,
 * dedupes and copies in one round trip (`media_import_paths`). */
export async function importPaths(
  platform: Platform,
  paths: string[],
  dropPoint: DropPoint,
  flyTo?: FlyTo,
): Promise<void> {
  if (paths.length === 0) return;

  const plan = await planBatchPlacements(platform, dropPoint, paths.length);
  useImportStore.getState().begin(paths.length);

  let z = plan.primaryZStart;
  const addedIds: string[] = [];
  const fonts: CopiedFont[] = [];
  const seenFontHashes = new Set<string>();
  let additions = new Map<string, NewFontFile[]>();
  const targetFor = (index: number): PlacementTarget => ({
    boardId: plan.primaryBoardId,
    boardOnly: plan.boardOnly,
    rect: plan.primaryRects[index],
    z: z++,
  });

  try {
    const results = await platform.media.importPaths(paths);
    for (let i = 0; i < results.length; i++) {
      if (useImportStore.getState().cancelRequested) break;
      const result = results[i];
      const fileName = paths[i].split(/[/\\]/).pop() ?? paths[i];
      const kind = detectMediaKind(fileName) ?? 'image';
      if (result.duplicateOf) {
        const dup = await findByHash(platform, result.hash);
        await announceDuplicate(
          platform,
          result.duplicateOf,
          dup?.deletedAt ?? null,
          dropPoint,
          flyTo,
        );
      } else if (kind === 'font') {
        if (!seenFontHashes.has(result.hash)) {
          seenFontHashes.add(result.hash);
          fonts.push({
            index: i,
            fileName,
            relPath: result.relPath,
            hash: result.hash,
            size: result.size,
            mime: result.mime,
          });
        }
      } else {
        const id = await createRow(platform, targetFor(i), {
          kind,
          relPath: result.relPath,
          fileName,
          hash: result.hash,
          size: result.size,
          mime: result.mime,
        });
        addedIds.push(id);
      }
      useImportStore.getState().progress(i + 1);
    }
    if (fonts.length > 0) {
      const made = await createFontFamilies(platform, fonts, targetFor);
      addedIds.push(...made.addedIds);
      additions = made.additions;
    }
  } catch (err) {
    logger.error('Folder/Files import failed', err);
  }

  await finishBatch(platform, addedIds);
  await addFontsToFamilies(platform, additions, dropPoint);
}
