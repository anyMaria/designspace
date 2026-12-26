import { create } from 'zustand';

interface QuickAddState {
  open: boolean;
  /** Over the full app instead of in the small window, with room for every detail. */
  wide: boolean;
  /** When it was opened: what is newer is in its list. */
  since: string;
  /** Links and pictures the owner copies, in any program, are added by themselves. */
  collecting: boolean;
  /** The series that what is added becomes a part of. */
  seriesId: string | null;
  setOpen: (open: boolean) => void;
  setWide: (wide: boolean) => void;
  setCollecting: (collecting: boolean) => void;
}

export const useQuickAddStore = create<QuickAddState>((set) => ({
  open: false,
  wide: false,
  since: '',
  collecting: false,
  seriesId: null,
  // Leaving Quick add always stops collecting: nothing watches the clipboard unseen.
  setOpen: (open) =>
    set((s) =>
      open === s.open
        ? {}
        : open
          ? { open, wide: false, since: new Date().toISOString() }
          : { open, wide: false, collecting: false },
    ),
  setWide: (wide) => set({ wide }),
  setCollecting: (collecting) => set({ collecting }),
}));
