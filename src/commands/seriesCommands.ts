import type { Platform } from '@/platform/types';
import { newId } from '@/lib/ids';
import { indexSeries, itemsOfSeries, type SeriesIndex } from '@/lib/series';
import { normalize } from '@/lib/normalize';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useTermStore } from '@/state/termStore';
import type { Series, SeriesPart, SeriesTemplate } from '@/state/types';
import { createCompositeCommand } from './composite';
import { createBulkSetItemFieldCommand, createResizeItemsCommand } from './itemCommands';
import { createBulkAddTermCommand, createBulkRemoveTermCommand } from './itemTermCommands';
import { added, changed, createRowsCommand, removed } from './rowCommands';
import type { Command } from './types';

const ROW_GAP = 24;

function currentIndex(): SeriesIndex {
  const { series, series_parts } = usePlaygroundStore.getState();
  return indexSeries(series, series_parts, useLibraryStore.getState().items);
}

export function createCreateSeriesCommand(
  platform: Platform,
  name: string,
  template: SeriesTemplate,
  itemIds: string[] = [],
): { command: Command; series: Series } {
  const now = new Date().toISOString();
  const series: Series = {
    id: newId(),
    name,
    topic: '',
    creator: '',
    template,
    termIds: [],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  const make = createRowsCommand(platform, 'New series', [added('series', series)]);
  const command =
    itemIds.length > 0
      ? createCompositeCommand(make.label, [
          make,
          createMoveToSeriesCommand(platform, series.id, itemIds),
        ])
      : make;
  return { command, series };
}

/** A new part for each group of items (an empty group makes a part to fill in later). The shared
 * creator and tags are given to the items. */
export function createAddPartsCommand(
  platform: Platform,
  seriesId: string,
  groups: string[][],
): Command {
  const index = currentIndex();
  const series = usePlaygroundStore.getState().series.get(seriesId);
  const last = index.parts.get(seriesId)?.at(-1)?.sort ?? 0;
  const parts = groups.map((_, i): SeriesPart => ({
    id: newId(),
    seriesId,
    sort: last + i + 1,
    title: '',
    done: false,
    notes: {},
    createdAt: new Date().toISOString(),
  }));
  const ids = groups.flat();
  const { items } = useLibraryStore.getState();
  const noArtist = ids.filter((id) => !items.get(id)?.artist);
  return createCompositeCommand(groups.length > 1 ? 'Add parts' : 'Add part', [
    createRowsCommand(
      platform,
      '',
      parts.map((p) => added('series_parts', p)),
    ),
    ...groups.map((group, i) =>
      createBulkSetItemFieldCommand(platform, group, 'partId', parts[i].id),
    ),
    ...(series?.creator && noArtist.length > 0
      ? [createBulkSetItemFieldCommand(platform, noArtist, 'artist', series.creator)]
      : []),
    ...(series?.termIds ?? []).flatMap((id) => {
      const term = useTermStore.getState().terms.get(id);
      return term && ids.length > 0
        ? [createBulkAddTermCommand(platform, ids, term.facet, { id })]
        : [];
    }),
  ]);
}

/** Items leave the series they are in. A part that has nothing left goes too. */
export function createTakeOutOfSeriesCommand(platform: Platform, itemIds: string[]): Command {
  const { items } = useLibraryStore.getState();
  const { series_parts } = usePlaygroundStore.getState();
  const index = currentIndex();
  const partIds = new Set(itemIds.flatMap((id) => items.get(id)?.partId ?? []));
  const empty = [...partIds].flatMap((id) => {
    const part = series_parts.get(id);
    const stays = (index.items.get(id) ?? []).some((i) => !itemIds.includes(i.id));
    const written = part?.title || Object.values(part?.notes ?? {}).some(Boolean);
    return part && !stays && !written ? [part] : [];
  });
  return createCompositeCommand('Take out of the series', [
    createBulkSetItemFieldCommand(platform, itemIds, 'partId', null),
    createRowsCommand(
      platform,
      '',
      empty.map((part) => removed('series_parts', part)),
    ),
  ]);
}

/** Each item becomes the next part, and leaves the series it was in. */
export function createMoveToSeriesCommand(
  platform: Platform,
  seriesId: string,
  itemIds: string[],
): Command {
  const { items } = useLibraryStore.getState();
  const elsewhere = itemIds.filter((id) => items.get(id)?.partId);
  const add = createAddPartsCommand(
    platform,
    seriesId,
    itemIds.map((id) => [id]),
  );
  return elsewhere.length === 0
    ? add
    : createCompositeCommand(add.label, [createTakeOutOfSeriesCommand(platform, elsewhere), add]);
}

/** The part goes; its items stay where they are. */
export function createRemovePartCommand(platform: Platform, part: SeriesPart): Command {
  const ids = (currentIndex().items.get(part.id) ?? []).map((i) => i.id);
  return createCompositeCommand('Remove part', [
    createBulkSetItemFieldCommand(platform, ids, 'partId', null),
    createRowsCommand(platform, '', [removed('series_parts', part)]),
  ]);
}

/** Two parts become one, such as the pictures of one post. */
export function createJoinPartCommand(
  platform: Platform,
  into: SeriesPart,
  part: SeriesPart,
): Command {
  const ids = (currentIndex().items.get(part.id) ?? []).map((i) => i.id);
  const notes = { ...into.notes };
  for (const [field, text] of Object.entries(part.notes))
    if (text) notes[field] = notes[field] ? `${notes[field]}\n${text}` : text;
  return createCompositeCommand('Join parts', [
    createBulkSetItemFieldCommand(platform, ids, 'partId', into.id),
    createRowsCommand(platform, '', [
      ...changed('series_parts', into.id, { notes, title: into.title || part.title }),
      removed('series_parts', part),
    ]),
  ]);
}

export function createMovePartCommand(
  platform: Platform,
  part: SeriesPart,
  direction: -1 | 1,
): Command | null {
  const parts = currentIndex().parts.get(part.seriesId) ?? [];
  const i = parts.findIndex((p) => p.id === part.id);
  const other = parts[i + direction];
  if (!other) return null;
  // Equal numbers can come from two devices that added a part at once.
  const sort = other.sort === part.sort ? other.sort + direction / 2 : other.sort;
  return createRowsCommand(platform, 'Move part', [
    ...changed('series_parts', part.id, { sort }),
    ...changed('series_parts', other.id, { sort: part.sort }),
  ]);
}

function itemIdsOf(seriesId: string): string[] {
  return itemsOfSeries(currentIndex(), seriesId).map((i) => i.id);
}

export function createSetSeriesCreatorCommand(
  platform: Platform,
  seriesId: string,
  creator: string,
): Command {
  return createCompositeCommand('Set creator', [
    createRowsCommand(platform, '', changed('series', seriesId, { creator })),
    createBulkSetItemFieldCommand(platform, itemIdsOf(seriesId), 'artist', creator || null),
  ]);
}

export function createAddSeriesTagCommand(
  platform: Platform,
  seriesId: string,
  name: string,
): Command {
  const tag = createBulkAddTermCommand(platform, itemIdsOf(seriesId), 'tag', { name });
  let row: Command | null = null;
  return {
    label: 'Tag the series',
    do: async () => {
      await tag.do();
      const term = [...useTermStore.getState().terms.values()].find(
        (t) => t.facet === 'tag' && t.nameNorm === normalize(name),
      );
      const series = usePlaygroundStore.getState().series.get(seriesId);
      if (!term || !series || series.termIds.includes(term.id)) return;
      row = createRowsCommand(
        platform,
        '',
        changed('series', seriesId, { termIds: [...series.termIds, term.id] }),
      );
      await row.do();
    },
    undo: async () => {
      await row?.undo();
      row = null;
      await tag.undo();
    },
  };
}

export function createRemoveSeriesTagCommand(
  platform: Platform,
  seriesId: string,
  termId: string,
): Command {
  const termIds = usePlaygroundStore.getState().series.get(seriesId)?.termIds ?? [];
  return createCompositeCommand('Remove tag from the series', [
    createRowsCommand(
      platform,
      '',
      changed('series', seriesId, { termIds: termIds.filter((id) => id !== termId) }),
    ),
    createBulkRemoveTermCommand(platform, itemIdsOf(seriesId), termId),
  ]);
}

/** On the open board: the parts in one row, the items of a part under each other. */
export function createLineUpSeriesCommand(platform: Platform, seriesId: string): Command | null {
  const index = currentIndex();
  const { placements } = useLibraryStore.getState();
  const columns = (index.parts.get(seriesId) ?? [])
    .map((p) => (index.items.get(p.id) ?? []).flatMap((i) => placements.get(i.id) ?? []))
    .filter((c) => c.length > 0);
  if (columns.length === 0) return null;
  const all = columns.flat();
  const top = Math.min(...all.map((p) => p.y));
  let x = Math.min(...all.map((p) => p.x));
  const height = columns[0][0].h;
  const updates = columns.flatMap((column) => {
    const width = Math.max(...column.map((p) => (p.w / p.h) * height));
    let y = top;
    const placed = column.map((p) => {
      const h = (p.h / p.w) * width;
      const rect = { id: p.itemId, x, y, w: width, h };
      y += h + ROW_GAP;
      return rect;
    });
    x += width + ROW_GAP;
    return placed;
  });
  return createResizeItemsCommand(platform, updates, 'Line up series');
}
