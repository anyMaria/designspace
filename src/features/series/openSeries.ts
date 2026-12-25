import { indexSeries, itemsOfSeries } from '@/lib/series';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { seriesOnMap } from './seriesOnMap';

/** Opens the series when this card on the Library map is a stack. */
export function openStack(id: string): boolean {
  if (!seriesOnMap().stacks.has(id)) return false;
  const partId = useLibraryStore.getState().items.get(id)?.partId;
  const part = usePlaygroundStore.getState().series_parts.get(partId ?? '');
  if (!part) return false;
  usePlaygroundUiStore.getState().openSeries(part.seriesId);
  return true;
}

const GAP = 24;

/** The series that what is added now becomes a part of: the one that is open, or the one chosen in
 * Quick add. */
export function openSeriesId(): string | null {
  const ui = usePlaygroundUiStore.getState();
  const quick = useQuickAddStore.getState();
  const id = quick.open ? quick.seriesId : ui.view === 'series' ? ui.seriesId : null;
  const series = id ? usePlaygroundStore.getState().series.get(id) : null;
  return series && !series.deletedAt ? series.id : null;
}

/** Beside its last part, so a series grows as a row. */
export function nextSpotInOpenSeries(): { x: number; y: number } | null {
  const seriesId = openSeriesId();
  if (!seriesId) return null;
  const { series, series_parts } = usePlaygroundStore.getState();
  const { items, placements } = useLibraryStore.getState();
  const last = itemsOfSeries(indexSeries(series, series_parts, items), seriesId)
    .map((i) => placements.get(i.id))
    .filter((p) => !!p)
    .at(-1);
  return last ? { x: last.x + last.w + GAP + last.w / 2, y: last.y + last.h / 2 } : null;
}
