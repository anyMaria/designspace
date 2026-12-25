import { create } from 'zustand';

export interface Download {
  /** Which site it comes from. */
  host: string;
  /** 0 to 1, or `null` while that isn't known. */
  progress: number | null;
}

/** The links whose video or pictures are being downloaded now, by item id. */
interface DownloadState {
  downloads: Map<string, Download>;
  set: (id: string, download: Download) => void;
  remove: (id: string) => void;
}

export const useDownloadStore = create<DownloadState>((set) => ({
  downloads: new Map(),
  set: (id, download) => set((s) => ({ downloads: new Map(s.downloads).set(id, download) })),
  remove: (id) =>
    set((s) => {
      const downloads = new Map(s.downloads);
      downloads.delete(id);
      return { downloads };
    }),
}));
