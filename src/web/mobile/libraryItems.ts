import { isInLibrary } from '@/lib/boardScope';
import { useMemo } from 'react';
import { useSearchResults } from '@/features/search/useSearchResults';
import { useLibraryStore } from '@/state/libraryStore';
import type { Item } from '@/state/types';

/** Newest first. What belongs to a board only shows there, as on the PC. */
export function useLibraryItems(): Item[] {
  const items = useLibraryStore((s) => s.items);
  return useMemo(
    () =>
      [...items.values()]
        .filter((i) => !i.deletedAt && isInLibrary(i))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [items],
  );
}

export function useFoundItems(): Item[] {
  const all = useLibraryItems();
  const { matches } = useSearchResults();
  return useMemo(() => (matches ? all.filter((i) => matches.has(i.id)) : all), [all, matches]);
}

export function useInboxItems(): Item[] {
  const all = useLibraryItems();
  return useMemo(() => all.filter((i) => !i.sortedAt), [all]);
}
