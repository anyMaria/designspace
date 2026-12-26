import { indexSeries, stacksOf, type SeriesIndex } from '@/lib/series';
import { useConnectionsUiStore } from '@/state/connectionsUiStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useSettingsStore } from '@/state/settingsStore';
import type { Item, Series, SeriesPart } from '@/state/types';
import { en } from '@/i18n/en';

export interface SeriesOnMap {
  /** Item → what is written on its card. */
  badges: Map<string, string>;
  /** On the Library map: the item that is shown → the ones behind it. */
  stacks: Map<string, string[]>;
}

const NOTHING: SeriesOnMap = { badges: new Map(), stacks: new Map() };

let last: { key: unknown[]; index: SeriesIndex } | null = null;

/** The index of what is loaded now; made again only when something changed. */
export function currentSeriesIndex(
  series: Map<string, Series>,
  parts: Map<string, SeriesPart>,
  items: Map<string, Item>,
): SeriesIndex {
  const key = [series, parts, items];
  if (!last || last.key.some((k, i) => k !== key[i]))
    last = { key, index: indexSeries(series, parts, items) };
  return last.index;
}

/** Only when the owner asked for stacks in Settings, because otherwise items seem to disappear when
 * they join a series. While connections are shown for series, every part is there by itself. */
export function areSeriesStacked(): boolean {
  const { mode, activeCriteria } = useConnectionsUiStore.getState();
  const connected = mode !== 'off' && activeCriteria.includes('series');
  return useSettingsStore.getState().stackSeries && !connected;
}

/** The parts carry their number. On the Library map a series can be one stack. */
export function seriesOnMap(): SeriesOnMap {
  const { series, series_parts } = usePlaygroundStore.getState();
  if (series_parts.size === 0) return NOTHING;
  const { items, placements, libraryBoardId } = useLibraryStore.getState();
  const index = currentSeriesIndex(series, series_parts, items);
  const badges = new Map<string, string>();
  const stacks = new Map<string, string[]>();
  for (const [id, parts] of index.parts) {
    const { partName } = series.get(id)!.template;
    parts.forEach((part, i) => {
      for (const item of index.items.get(part.id) ?? [])
        badges.set(item.id, en.series.partLabel(partName, i + 1));
    });
  }
  const [first] = placements.values();
  if (first?.boardId === libraryBoardId && areSeriesStacked())
    for (const stack of stacksOf(index, series, placements)) {
      stacks.set(stack.coverId, stack.ids.slice(1));
      badges.set(stack.coverId, en.series.stack(stack.name, stack.count));
    }
  return { badges, stacks };
}
