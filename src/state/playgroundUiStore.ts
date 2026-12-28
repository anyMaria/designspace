import { create } from 'zustand';

/** Which full-window place of Patch 4 is open: the series, or the notebook. */
interface PlaygroundUiState {
  view: 'series' | 'notebook' | null;
  /** The open series; null = all of them. */
  seriesId: string | null;
  /** Things that are waiting for the owner to choose a series, or a page, for them. */
  choosingFor: string[];
  /** The open notebook, or the one the open page is in. */
  notebookId: string | null;
  pageId: string | null;
  openSeries: (id?: string | null, choosingFor?: string[]) => void;
  openNotebook: (id?: string | null, choosingFor?: string[]) => void;
  openPage: (notebookId: string, pageId: string | null) => void;
  close: () => void;
}

export const usePlaygroundUiStore = create<PlaygroundUiState>((set) => ({
  view: null,
  seriesId: null,
  choosingFor: [],
  notebookId: null,
  pageId: null,
  openSeries: (seriesId = null, choosingFor = []) => set({ view: 'series', seriesId, choosingFor }),
  openNotebook: (notebookId = null, choosingFor = []) =>
    set({ view: 'notebook', notebookId, pageId: null, choosingFor }),
  openPage: (notebookId, pageId) => set({ view: 'notebook', notebookId, pageId }),
  close: () => set({ view: null, choosingFor: [] }),
}));
