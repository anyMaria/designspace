import { expect, it } from 'vitest';
import type { Item, Series, SeriesPart } from '@/state/types';
import {
  buildConnectionIndex,
  computeHubs,
  formatHubLabel,
  formatSharedTooltip,
  scoreCandidates,
  type Criterion,
} from './connections';
import { seriesOfParts } from './series';

const item = (id: string, partId: string | null): Item =>
  ({ id, partId, createdAt: id, deletedAt: null }) as Item;
const series = new Map([
  ['s', { id: 's', name: 'Hand poses, part one', deletedAt: null } as Series],
  ['gone', { id: 'gone', name: 'Old', deletedAt: '2026' } as Series],
]);
const parts = new Map(
  [
    ['p1', 's'],
    ['p2', 's'],
    ['p3', 'gone'],
    ['p4', 'gone'],
  ].map(([id, seriesId]) => [id, { id, seriesId, sort: 0 } as SeriesPart]),
);
const index = buildConnectionIndex(
  [item('a', 'p1'), item('b', 'p2'), item('c', null), item('d', 'p3'), item('e', 'p4')],
  new Map(),
  new Map(),
  [],
  seriesOfParts(series, parts),
);

it('connects the parts of a series, and says which one', () => {
  const [found, ...more] = scoreCandidates('a', ['series'], index);
  expect(found.id).toBe('b');
  expect(more).toEqual([]);
  const labels = { series: 'Series' } as Record<Criterion, string>;
  expect(formatSharedTooltip(found.shared, new Map(), labels)).toBe('Series: Hand poses, part one');
  const { hubs } = computeHubs(['a', 'b', 'c'], ['series'], index);
  expect(hubs.map((h) => formatHubLabel(h, new Map(), new Map()))).toEqual([
    'Hand poses, part one',
  ]);
});

it('leaves out removed series', () => {
  expect(scoreCandidates('d', ['series'], index)).toEqual([]);
});
