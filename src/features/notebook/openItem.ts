import { isPage } from '@/lib/pages';
import { useFocusStore } from '@/state/focusStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';

/** Opens what a page shows or names. */
export function openItem(id: string): void {
  const item = useLibraryStore.getState().items.get(id);
  if (!item || item.deletedAt) return;
  if (isPage(item)) usePlaygroundUiStore.getState().openPage(item.notebookId ?? '', id);
  else if (canFocus(item.kind) && !item.fontCollection) useFocusStore.getState().open(id);
}

export function canFocus(kind: string): boolean {
  return ['image', 'video', 'pdf', 'font', 'link'].includes(kind);
}
