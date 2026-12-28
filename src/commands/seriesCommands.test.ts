import { beforeEach, describe, expect, it } from 'vitest';
import { currentSeriesIndex, seriesOnMap } from '@/features/series/seriesOnMap';
import { BUILT_IN_TEMPLATES } from '@/features/series/templates';
import { itemsOfSeries } from '@/lib/series';
import { useConnectionsUiStore } from '@/state/connectionsUiStore';
import { useLibraryStore } from '@/state/libraryStore';
import { loadPlayground, usePlaygroundStore } from '@/state/playgroundStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useTermStore } from '@/state/termStore';
import type { Series, SeriesPart } from '@/state/types';
import { dbPlatform, type DbPlatform } from '@/test/dbPlatform';
import { useHistoryStore } from './history';
import {
  createAddPartsCommand,
  createAddSeriesTagCommand,
  createCreateSeriesCommand,
  createJoinPartCommand,
  createLineUpSeriesCommand,
  createMovePartCommand,
  createMoveToSeriesCommand,
  createRemovePartCommand,
  createSetSeriesCreatorCommand,
  createTakeOutOfSeriesCommand,
} from './seriesCommands';
import { changed, createRowsCommand } from './rowCommands';
import type { Command } from './types';

let db: DbPlatform;
const run = (command: Command | null) => useHistoryStore.getState().execute(command!);
const undo = () => useHistoryStore.getState().undo();

function addItem(id: string, x: number, board = 'lib'): void {
  db.run(
    `INSERT INTO items (id, kind, title, status, created_at, updated_at)
     VALUES (?1, 'image', ?1, 'ok', 'now', 'now')`,
    [id],
  );
  db.run(
    `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
     VALUES (?, ?, ?, 0, 100, 200, 1, 'now')`,
    [board, id, x],
  );
}

async function makeSeries(itemIds: string[]): Promise<Series> {
  const { command, series } = createCreateSeriesCommand(
    db.platform,
    'Hand poses',
    BUILT_IN_TEMPLATES[0],
    itemIds,
  );
  await run(command);
  return series;
}

function index() {
  const { series, series_parts } = usePlaygroundStore.getState();
  return currentSeriesIndex(series, series_parts, useLibraryStore.getState().items);
}
const partsOf = (s: Series): SeriesPart[] => index().parts.get(s.id) ?? [];
const order = (s: Series): string[] => itemsOfSeries(index(), s.id).map((i) => i.id);

beforeEach(async () => {
  db = await dbPlatform();
  useHistoryStore.setState({ past: [], future: [] });
  useTermStore.setState({ terms: new Map(), itemTerms: new Map() });
  await loadPlayground(db.platform);
  ['a', 'b', 'c'].forEach((id, i) => addItem(id, i * 1000));
  db.open('lib');
});

describe('series', () => {
  it('makes a series from items in one step, and undo takes all of it back', async () => {
    const series = await makeSeries(['a', 'b']);
    expect(partsOf(series)).toHaveLength(2);
    expect(order(series)).toEqual(['a', 'b']);
    await undo();
    expect(db.select('SELECT * FROM series')).toEqual([]);
    expect(db.select('SELECT * FROM series_parts')).toEqual([]);
    expect(db.select('SELECT id FROM items WHERE part_id IS NOT NULL')).toEqual([]);
  });

  it('gives new parts the creator and the tags of the series', async () => {
    const series = await makeSeries(['a']);
    await run(createSetSeriesCreatorCommand(db.platform, series.id, 'Mira'));
    await run(createAddSeriesTagCommand(db.platform, series.id, 'hands'));
    await run(createAddPartsCommand(db.platform, series.id, [['b']]));
    const { items } = useLibraryStore.getState();
    expect([items.get('a')?.artist, items.get('b')?.artist]).toEqual(['Mira', 'Mira']);
    expect(db.select('SELECT item_id FROM item_terms ORDER BY item_id')).toEqual([
      { item_id: 'a' },
      { item_id: 'b' },
    ]);
  });

  it('takes an item out, and keeps the part only when something is written in it', async () => {
    const series = await makeSeries(['a', 'b']);
    const [first] = partsOf(series);
    const notes = { x: 'Start with the palm' };
    await run(createRowsCommand(db.platform, '', changed('series_parts', first.id, { notes })));
    await run(createTakeOutOfSeriesCommand(db.platform, ['a', 'b']));
    expect(partsOf(series).map((p) => p.id)).toEqual([first.id]);
    expect(order(series)).toEqual([]);
    await undo();
    expect(order(series)).toEqual(['a', 'b']);
  });

  it('moves an item to another series', async () => {
    const one = await makeSeries(['a', 'b']);
    const two = await makeSeries(['c']);
    await run(createMoveToSeriesCommand(db.platform, two.id, ['a']));
    expect([order(one), order(two)]).toEqual([['b'], ['c', 'a']]);
  });

  it('moves, joins and removes parts', async () => {
    const series = await makeSeries(['a', 'b', 'c']);
    await run(createMovePartCommand(db.platform, partsOf(series)[2], -1));
    expect(order(series)).toEqual(['a', 'c', 'b']);
    const [first, second] = partsOf(series);
    const notes = (id: string, text: string) =>
      run(createRowsCommand(db.platform, '', changed('series_parts', id, { notes: { f1: text } })));
    await notes(first.id, 'one');
    await notes(second.id, 'two');
    const [into, part] = partsOf(series);
    await run(createJoinPartCommand(db.platform, into, part));
    expect(partsOf(series)).toHaveLength(2);
    expect(partsOf(series)[0].notes).toEqual({ f1: 'one\ntwo' });
    await undo();
    expect(partsOf(series)).toHaveLength(3);
    expect(order(series)).toEqual(['a', 'c', 'b']);
    await run(createRemovePartCommand(db.platform, partsOf(series)[0]));
    expect(order(series)).toEqual(['c', 'b']);
    expect(useLibraryStore.getState().items.get('a')?.deletedAt).toBeNull();
  });

  it('undo of an old change keeps what was written since', async () => {
    const series = await makeSeries(['a']);
    const set = (patch: Partial<Series>) =>
      createRowsCommand(db.platform, '', changed('series', series.id, patch));
    const topic = set({ topic: 'Hands' });
    await topic.do();
    await set({ name: 'Feet' }).do();
    await topic.undo();
    expect(db.select('SELECT name, topic FROM series')).toEqual([{ name: 'Feet', topic: '' }]);
    expect(usePlaygroundStore.getState().series.get(series.id)).toMatchObject({
      name: 'Feet',
      topic: '',
    });
  });

  it('stays where it is on the map, unless the owner asked for stacks', async () => {
    await makeSeries(['a', 'b']);
    expect(seriesOnMap().stacks.size).toBe(0);
    expect(seriesOnMap().badges.get('a')).toBe('Part 1');
    useSettingsStore.setState({ stackSeries: true });
    expect(seriesOnMap().stacks).toEqual(new Map([['a', ['b']]]));
    expect(seriesOnMap().badges.get('a')).toBe('Hand poses · 2');
    // While series are shown in the connections, every part is there by itself.
    useConnectionsUiStore.getState().toggleCriterion('series');
    expect(seriesOnMap().stacks.size).toBe(0);
    expect(seriesOnMap().badges.get('b')).toBe('Part 2');
    useConnectionsUiStore.getState().toggleCriterion('series');
    db.run(`UPDATE placements SET board_id = 'b'`);
    db.open('b');
    expect(seriesOnMap().stacks.size).toBe(0);
    expect(seriesOnMap().badges.get('b')).toBe('Part 2');
    useSettingsStore.setState({ stackSeries: false });
  });

  it('lines its parts up in a row of the same height', async () => {
    const series = await makeSeries(['a', 'b', 'c']);
    await run(createLineUpSeriesCommand(db.platform, series.id));
    const xs = ['a', 'b', 'c'].map((id) => useLibraryStore.getState().placements.get(id)?.x);
    expect(xs).toEqual([0, 124, 248]);
  });
});
