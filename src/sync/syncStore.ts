import { create } from 'zustand';
import type { StorageInfo } from './api';

export type SyncPhase =
  /** Sync isn't set up on this device. */
  | 'off'
  | 'syncing'
  | 'idle'
  /** No connection, or Offline mode. What changes is kept and sent later. */
  | 'offline'
  /** The device was signed out. */
  | 'signed_out'
  | 'error';

interface SyncState {
  phase: SyncPhase;
  /** The Worker's address (PC). */
  address: string | null;
  error: string | null;
  lastSyncAt: number | null;
  storage: StorageInfo | null;
  /** Files on this device that still have to go up. */
  filesLeft: number;
  /** Originals on Cloudflare that the PC doesn't have yet. */
  waiting: number;
  storageFull: boolean;
  /** Whether Claude is connected; null while that isn't known. */
  claude: boolean | null;
}

export const useSyncStore = create<SyncState>(() => ({
  phase: 'off',
  address: null,
  error: null,
  lastSyncAt: null,
  storage: null,
  filesLeft: 0,
  waiting: 0,
  storageFull: false,
  claude: null,
}));

/** 0 = fine, 1 = getting full, 2 = nearly full, 3 = uploads have stopped. */
export function storageLevel(storage: StorageInfo | null, storageFull = false): 0 | 1 | 2 | 3 {
  if (storageFull) return 3;
  if (!storage) return 0;
  if (storage.used >= storage.stop) return 3;
  if (storage.used >= storage.warnHigh) return 2;
  return storage.used >= storage.warn ? 1 : 0;
}
