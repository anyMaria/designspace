import { create } from 'zustand';

/** The video whose thumbnail is being chosen, in the dialog that the shell shows once. */
interface ThumbnailState {
  itemId: string | null;
  open: (itemId: string) => void;
  close: () => void;
}

export const useThumbnailStore = create<ThumbnailState>((set) => ({
  itemId: null,
  open: (itemId) => set({ itemId }),
  close: () => set({ itemId: null }),
}));
