import { create } from 'zustand';

interface QuickAddState {
  open: boolean;
  /** When it was opened: what is newer is in its list. */
  since: string;
  /** Links and pictures the owner copies, in any program, are added by themselves. */
  collecting: boolean;
  /** The series that what is added becomes a part of. */
  seriesId: string | null;
  /** The item whose note is being typed. Its link isn't swapped for its video meanwhile. */
  editing: string | null;
  setOpen: (open: boolean) => void;
  setCollecting: (collecting: boolean) => void;
  setEditing: (editing: string | null) => void;
}

export const useQuickAddStore = create<QuickAddState>((set) => ({
  open: false,
  since: '',
  collecting: false,
  seriesId: null,
  editing: null,
  // Leaving Quick add always stops collecting: nothing watches the clipboard unseen.
  setOpen: (open) =>
    set((s) =>
      open === s.open
        ? {}
        : open
          ? { open, since: new Date().toISOString() }
          : { open, collecting: false, editing: null },
    ),
  setCollecting: (collecting) => set({ collecting }),
  setEditing: (editing) => set({ editing }),
}));
