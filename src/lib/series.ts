import { seriesValue } from './connections';
import type { Item, Placement, Series, SeriesPart } from '@/state/types';

/** Reading series: which items are in which part, and what stands in for a whole series on the
 * Library map (Patch 4 · 2). */

export interface SeriesIndex {
  /** Series id → its parts, in order. */
  parts: Map<string, SeriesPart[]>;
  /** Part id → its items, oldest first. */
  items: Map<string, Item[]>;
}

export function indexSeries(
  allSeries: ReadonlyMap<string, Series>,
  allParts: ReadonlyMap<string, SeriesPart>,
  allItems: ReadonlyMap<string, Item>,
): SeriesIndex {
  const parts = new Map<string, SeriesPart[]>();
  for (const part of allParts.values()) {
    const series = allSeries.get(part.seriesId);
    if (!series || series.deletedAt) continue;
    const list = parts.get(part.seriesId);
    if (list) list.push(part);
    else parts.set(part.seriesId, [part]);
  }
  for (const list of parts.values()) list.sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));

  const items = new Map<string, Item[]>();
  if (parts.size > 0)
    for (const item of allItems.values()) {
      if (!item.partId || item.deletedAt) continue;
      const list = items.get(item.partId);
      if (list) list.push(item);
      else items.set(item.partId, [item]);
    }
  for (const list of items.values()) list.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { parts, items };
}

/** Part id → what connects it to the other parts, for `buildConnectionIndex`. */
export function seriesOfParts(
  allSeries: ReadonlyMap<string, Series>,
  allParts: ReadonlyMap<string, SeriesPart>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of allParts.values()) {
    const series = allSeries.get(part.seriesId);
    if (series && !series.deletedAt) out.set(part.id, seriesValue(series));
  }
  return out;
}

export function itemsOfSeries(index: SeriesIndex, seriesId: string): Item[] {
  return (index.parts.get(seriesId) ?? []).flatMap((p) => index.items.get(p.id) ?? []);
}

export interface Stack {
  /** The item that is shown. */
  coverId: string;
  /** All its items on this map, the cover first. */
  ids: string[];
  seriesId: string;
  name: string;
  count: number;
}

/** On the Library map a series is one stack: its first item, with the others behind it. */
export function stacksOf(
  index: SeriesIndex,
  allSeries: ReadonlyMap<string, Series>,
  placements: ReadonlyMap<string, Placement>,
): Stack[] {
  const stacks: Stack[] = [];
  for (const [seriesId, parts] of index.parts) {
    const ids = itemsOfSeries(index, seriesId)
      .map((i) => i.id)
      .filter((id) => placements.has(id));
    if (ids.length < 2) continue;
    stacks.push({
      coverId: ids[0],
      ids,
      seriesId,
      name: allSeries.get(seriesId)?.name ?? '',
      count: parts.length,
    });
  }
  return stacks;
}
