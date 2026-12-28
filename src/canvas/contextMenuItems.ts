import { isInLibrary } from '@/lib/boardScope';
import { isPage } from '@/lib/pages';
import type { Item } from '@/state/types';
import { isMediaItem } from '@/lib/itemKinds';
import { noteColorNames, type NoteColor } from '@/design/tokens';
import type { AlignAction } from './alignActions';

export type ContextMenuItemId =
  | 'copy-image'
  | 'add-favorite'
  | 'remove-favorite'
  | 'adjust-crop'
  | 'reset-crop'
  | 'show-in-explorer'
  | 'bring-to-front'
  | 'send-to-back'
  | 'tidy-up'
  | `align-${Exclude<AlignAction, 'tidy-up'>}`
  | 'connect-to'
  | 'back-to-inbox'
  | 'make-palette'
  | 'combine-palette'
  | 'edit-palette'
  | 'copy-colors'
  | 'create-board'
  | 'add-to-library'
  | 'keep-on-board-only'
  | 'remove-from-board'
  | 'make-type-collection'
  | 'add-to-type-collection'
  | 'remove-from-type-collection'
  | 'edit-note'
  | 'open-page'
  | 'back-to-notebook'
  | 'note-to-notebook'
  | 'link-change-picture'
  | 'link-try-again'
  | 'video-thumbnail'
  | 'link-get-file'
  | 'link-get-files'
  | 'link-keep'
  | 'add-to-series'
  | 'add-to-page'
  | 'description-add'
  | 'description-edit'
  | `note-color-${NoteColor}`
  | 'move-to-trash';

/** The right-click "Align" entries, in order (tidy up has its own entry). */
const ALIGN_MENU_ACTIONS: Exclude<AlignAction, 'tidy-up'>[] = [
  'left',
  'hcenter',
  'right',
  'top',
  'vcenter',
  'bottom',
  'distribute-x',
  'distribute-y',
  'same-width',
  'same-height',
];

const isMedia = (i: Item): boolean => isMediaItem(i);
const isFamily = (i: Item): boolean => i.kind === 'font' && !i.fontCollection;
const isCollection = (i: Item): boolean => i.kind === 'font' && !!i.fontCollection;

/** On a board: bring what is only here into the library, or keep the library's items only here. */
function scopeEntries(items: Item[], onBoard: boolean): ContextMenuItemId[] {
  if (!onBoard || items.length === 0) return [];
  const out: ContextMenuItemId[] = [];
  if (items.some((i) => !isInLibrary(i))) out.push('add-to-library');
  if (items.some(isInLibrary)) out.push('keep-on-board-only');
  return out;
}

/** Which right-click entries make sense for what was clicked (Patch 1 · B6), in menu order. */
/** `cropped`: the single clicked picture has an owner's crop (Patch 2 · C3). */
export function contextMenuItemIds(
  items: Item[],
  ctx: {
    onBoard: boolean;
    /** The board that is open. */
    boardId?: string | null;
    cropped?: boolean;
    inCollection?: boolean;
    canFetchLinks?: boolean;
    /** The clicked links can become their file (one link to a file), or their video or pictures. */
    filesFrom?: 'direct' | 'page' | null;
    /** Some of them look unfinished, and can be told to stay links. */
    canStayLinks?: boolean;
  },
): ContextMenuItemId[] {
  const ids: ContextMenuItemId[] = [];
  // A page only visits the map: it stays in its notebook, and can go back there.
  if (items.length > 0 && items.every(isPage)) {
    if (items.length === 1) ids.push('open-page');
    ids.push('back-to-notebook', 'bring-to-front', 'send-to-back', 'move-to-trash');
    return ids;
  }
  // Notes are written, not collected: a short menu of their own.
  if (items.length > 0 && items.every((i) => i.kind === 'note')) {
    if (items.length === 1) ids.push('edit-note');
    ids.push(...noteColorNames.map((c): ContextMenuItemId => `note-color-${c}`));
    ids.push('bring-to-front', 'send-to-back');
    if (!items.some(isPage)) ids.push('note-to-notebook');
    ids.push(...scopeEntries(items, ctx.onBoard), 'move-to-trash');
    return ids;
  }
  if (items.length === 1 && items[0]?.kind === 'image') ids.push('copy-image');
  if (items.length === 1 && ctx.cropped) ids.push('adjust-crop', 'reset-crop');
  // Favourites: media items only (Patch 2 · C6).
  if (items.length > 0 && items.every(isMedia))
    ids.push(items.every((i) => i.favorite) ? 'remove-favorite' : 'add-favorite');
  if (items.length > 0 && items.every((i) => !!i.filePath)) ids.push('show-in-explorer');
  ids.push('bring-to-front', 'send-to-back');
  if (items.length >= 2)
    ids.push(...ALIGN_MENU_ACTIONS.map((a): ContextMenuItemId => `align-${a}`));
  if (items.length >= 2) ids.push('tidy-up');
  if (items.length === 1) ids.push('connect-to');
  if (items.length > 0 && items.every(isMedia)) ids.push('add-to-series');
  if (items.length > 0 && !items.some(isPage)) ids.push('add-to-page');
  if (items.length > 0 && items.every(isMedia)) ids.push('back-to-inbox');
  // One photo with sampled colours: open it in the Color studio (Patch 2 · E7).
  if (items.length === 1 && items[0]?.kind === 'image' && (items[0].palette?.length ?? 0) > 0)
    ids.push('make-palette');
  if (items.length === 1 && items[0]?.kind === 'video' && items[0].status === 'ok')
    ids.push('video-thumbnail');
  if (ctx.filesFrom) ids.push(ctx.filesFrom === 'direct' ? 'link-get-file' : 'link-get-files');
  if (ctx.canStayLinks) ids.push('link-keep');
  // One link: give it a picture of your own, or look for one again (Patch 3 · B3).
  if (items.length === 1 && items[0]?.kind === 'link') {
    ids.push('link-change-picture');
    if (ctx.canFetchLinks) ids.push('link-try-again');
  }
  // One media item: add or edit its long description (Patch 1 · E4).
  const only = items.length === 1 ? items[0] : null;
  if (only && isMediaItem(only))
    ids.push(only.descriptionText?.trim() ? 'description-edit' : 'description-add');
  const allSwatches = items.length > 0 && items.every((i) => i.kind === 'swatch');
  if (allSwatches && items.length >= 2) ids.push('combine-palette');
  if (allSwatches && items.length === 1) ids.push('edit-palette', 'copy-colors');
  // Type collections (Patch 2 · F5).
  if (items.length >= 2 && items.every(isFamily)) ids.push('make-type-collection');
  const collections = items.filter(isCollection);
  const families = items.filter(isFamily);
  if (
    collections.length === 1 &&
    families.length >= 1 &&
    collections.length + families.length === items.length
  ) {
    const have = collections[0].fontCollection?.ids ?? [];
    if (families.some((f) => !have.includes(f.id))) ids.push('add-to-type-collection');
  }
  if (items.length === 1 && ctx.inCollection) ids.push('remove-from-type-collection');
  ids.push('create-board');
  ids.push(...scopeEntries(items, ctx.onBoard));
  // What is only on this board can't leave it without going to the Trash.
  if (ctx.onBoard && items.some((i) => isInLibrary(i) || i.originBoardId !== ctx.boardId))
    ids.push('remove-from-board');
  ids.push('move-to-trash');
  return ids;
}
