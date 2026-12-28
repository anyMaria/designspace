import { create } from 'zustand';
import { isPage } from '@/lib/pages';
import { useLibraryStore } from './libraryStore';
import { usePlaygroundUiStore } from './playgroundUiStore';

/** Which note (if any) is being edited in place — §2.11. Only one note editor is ever open at
 * once, mirroring Focus view's own single-`itemId` shape. */
interface NoteEditState {
  itemId: string | null;
  open: (id: string) => void;
  close: () => void;
}

export const useNoteEditStore = create<NoteEditState>((set) => ({
  itemId: null,
  open: (id) => {
    // A page is written in its notebook, not on its card.
    const item = useLibraryStore.getState().items.get(id);
    if (item && isPage(item)) usePlaygroundUiStore.getState().openPage(item.notebookId!, id);
    else set({ itemId: id });
  },
  close: () => set({ itemId: null }),
}));
