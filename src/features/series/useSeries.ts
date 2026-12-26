import { useMemo } from 'react';
import { seriesOfParts, type SeriesIndex } from '@/lib/series';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { Series } from '@/state/types';
import { currentSeriesIndex } from './seriesOnMap';

export function useSeriesIndex(): SeriesIndex {
  const series = usePlaygroundStore((s) => s.series);
  const parts = usePlaygroundStore((s) => s.series_parts);
  const items = useLibraryStore((s) => s.items);
  return currentSeriesIndex(series, parts, items);
}

/** What connects the parts of every series, for `buildConnectionIndex`. */
export function useSeriesOfParts(): Map<string, string> {
  const series = usePlaygroundStore((s) => s.series);
  const parts = usePlaygroundStore((s) => s.series_parts);
  return useMemo(() => seriesOfParts(series, parts), [series, parts]);
}

/** Newest first, without the removed ones. */
export function useLiveSeries(): Series[] {
  const all = usePlaygroundStore((s) => s.series);
  return useMemo(
    () =>
      [...all.values()]
        .filter((s) => !s.deletedAt)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [all],
  );
}
