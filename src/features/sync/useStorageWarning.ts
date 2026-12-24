import { useEffect } from 'react';
import { en } from '@/i18n/en';
import { useToastStore } from '@/state/toastStore';
import { storageLevel, useSyncStore } from '@/sync/syncStore';

/** Says it once per level, the first time the space passes 8 or 9 GB or runs out. */
export function useStorageWarning(): void {
  const level = useSyncStore((s) => storageLevel(s.storage, s.storageFull));
  useEffect(() => {
    const KEY = 'designspace.sync.storageLevel';
    const said = Number(localStorage.getItem(KEY) ?? 0);
    if (level > said)
      useToastStore.getState().show(en.sync.storageWarn[level], { duration: 15_000 });
    // Below the line again: the next time counts as new. Not at 0, which is also "not known yet".
    if (level !== said && (level > said || useSyncStore.getState().storage))
      localStorage.setItem(KEY, String(level));
  }, [level]);
}
