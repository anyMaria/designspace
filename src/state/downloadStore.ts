import { create } from 'zustand';

export interface Download {
  /** Which site it comes from. */
  host: string;
  /** 0 to 1, or `null` while that isn't known. */
  progress: number | null;
}

/** Why a link stayed a link: an `AppError` code or one of `getFiles`, and JDownloader's own words. */
export interface DownloadProblem {
  code: string;
  note?: string;
}

/** Videos and pictures from links, by item id. */
interface DownloadState {
  /** Being downloaded now. */
  downloads: Map<string, Download>;
  /** What didn't work since the app started, until it is tried again or put away. */
  failed: Map<string, DownloadProblem>;
  /** Links the app could try as well, if the owner wants. */
  offered: string[];
  set: (id: string, download: Download) => void;
  remove: (id: string) => void;
  fail: (id: string, problem: DownloadProblem) => void;
  offer: (ids: string[]) => void;
  /** The owner decided about these: nothing more to say about them. */
  settle: (ids: string[]) => void;
  /** Puts away what failed and what was offered. */
  putAway: () => void;
}

const without = <T>(map: Map<string, T>, id: string): Map<string, T> =>
  new Map([...map].filter(([key]) => key !== id));

export const useDownloadStore = create<DownloadState>((set) => ({
  downloads: new Map(),
  failed: new Map(),
  offered: [],
  set: (id, download) =>
    set((s) => ({
      downloads: new Map(s.downloads).set(id, download),
      failed: without(s.failed, id),
      offered: s.offered.filter((x) => x !== id),
    })),
  remove: (id) => set((s) => ({ downloads: without(s.downloads, id) })),
  fail: (id, problem) => set((s) => ({ failed: new Map(s.failed).set(id, problem) })),
  offer: (ids) => set((s) => ({ offered: [...new Set([...s.offered, ...ids])] })),
  settle: (ids) =>
    set((s) => ({
      failed: new Map([...s.failed].filter(([id]) => !ids.includes(id))),
      offered: s.offered.filter((id) => !ids.includes(id)),
    })),
  putAway: () => set({ failed: new Map(), offered: [] }),
}));
