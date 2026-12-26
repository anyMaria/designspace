import type { InkStroke, Notebook, Series, SeriesPart } from '@/state/types';

/** The simple tables of Patch 4: what each value is called in the database. */
export interface RowTypes {
  series: Series;
  series_parts: SeriesPart;
  notebooks: Notebook;
  ink: InkStroke;
}
export type RowTable = keyof RowTypes;

type Columns<T> = { [K in keyof T]-?: string };

export const ROW_COLUMNS: { [T in RowTable]: Columns<RowTypes[T]> } = {
  series: {
    id: 'id',
    name: 'name',
    topic: 'topic',
    creator: 'creator',
    template: 'template',
    termIds: 'term_ids',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  },
  series_parts: {
    id: 'id',
    seriesId: 'series_id',
    sort: 'sort',
    title: 'title',
    done: 'done',
    notes: 'notes',
    createdAt: 'created_at',
  },
  notebooks: {
    id: 'id',
    name: 'name',
    color: 'color',
    icon: 'icon',
    coverId: 'cover_id',
    sort: 'sort',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  },
  ink: {
    id: 'id',
    boardId: 'board_id',
    tool: 'tool',
    color: 'color',
    width: 'width',
    points: 'points',
    createdAt: 'created_at',
  },
};

export function toDbValue(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return JSON.stringify(value);
}
