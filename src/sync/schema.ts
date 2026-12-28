/** What is kept the same on every device (docs/SYNC_PLAN.md). Everything not listed here stays on
 * the device it belongs to: file paths, a board's camera, thumbnails' bookkeeping, "last viewed".
 *
 * A row is identified by its table and its key; its `fields` are merged one by one, the latest
 * change winning. Columns that only make sense together (position and size) are one field. */

export interface ParentRef {
  column: string;
  table: string;
  /** `null`: the reference is optional and is emptied when the parent is gone. */
  whenMissing: 'skip' | 'null';
}

export interface SyncTable {
  name: string;
  key: string[];
  /** Written once, when the row is made. */
  fixed: string[];
  fields: Record<string, string[]>;
  parents: ParentRef[];
}

/** In an order in which parents come before their children. */
export const SYNC_TABLES: SyncTable[] = [
  {
    name: 'boards',
    key: ['id'],
    fixed: ['kind', 'created_at'],
    fields: {
      name: ['name'],
      source_filter: ['source_filter'],
      settings: ['settings'],
      updated_at: ['updated_at'],
      deleted_at: ['deleted_at'],
    },
    parents: [],
  },
  {
    name: 'series',
    key: ['id'],
    fixed: ['created_at'],
    fields: {
      name: ['name'],
      topic: ['topic'],
      creator: ['creator'],
      template: ['template'],
      term_ids: ['term_ids'],
      updated_at: ['updated_at'],
      deleted_at: ['deleted_at'],
    },
    parents: [],
  },
  {
    name: 'series_parts',
    key: ['id'],
    fixed: ['series_id', 'created_at'],
    fields: { sort: ['sort'], title: ['title'], done: ['done'], notes: ['notes'] },
    parents: [{ column: 'series_id', table: 'series', whenMissing: 'skip' }],
  },
  {
    name: 'notebooks',
    key: ['id'],
    fixed: ['created_at'],
    fields: {
      name: ['name'],
      color: ['color'],
      icon: ['icon'],
      cover_id: ['cover_id'],
      sort: ['sort'],
      updated_at: ['updated_at'],
      deleted_at: ['deleted_at'],
    },
    parents: [],
  },
  {
    name: 'ink',
    key: ['id'],
    fixed: ['board_id', 'created_at'],
    fields: { stroke: ['tool', 'color', 'width', 'points'] },
    parents: [{ column: 'board_id', table: 'boards', whenMissing: 'skip' }],
  },
  {
    name: 'items',
    key: ['id'],
    fixed: ['kind', 'created_at'],
    fields: {
      title: ['title'],
      artist: ['artist'],
      why: ['why'],
      url: ['url'],
      source_url: ['source_url'],
      color: ['color'],
      favorite: ['favorite'],
      sorted_at: ['sorted_at'],
      deleted_at: ['deleted_at'],
      updated_at: ['updated_at'],
      origin_board_id: ['origin_board_id'],
      body: ['body', 'body_text'],
      description: ['description', 'description_text'],
      swatch_colors: ['swatch_colors'],
      font_family_key: ['font_family_key'],
      font_card: ['font_card'],
      font_collection: ['font_collection'],
      font_meta: ['font_meta'],
      link_meta: ['link_meta'],
      file: ['file_name', 'file_hash', 'file_size'],
      derived: ['mime', 'width', 'height', 'palette', 'color_families', 'phash', 'status'],
      video: ['duration_ms', 'poster_ms'],
      pdf: ['page_count', 'cover_page'],
      thumb_v: ['thumb_v'],
      cloud_skip: ['cloud_skip'],
      part_id: ['part_id'],
      notebook_id: ['notebook_id'],
      page_sort: ['page_sort'],
      icon: ['icon'],
    },
    parents: [
      { column: 'origin_board_id', table: 'boards', whenMissing: 'null' },
      { column: 'part_id', table: 'series_parts', whenMissing: 'null' },
      { column: 'notebook_id', table: 'notebooks', whenMissing: 'null' },
    ],
  },
  {
    name: 'terms',
    key: ['id'],
    fixed: ['created_at'],
    fields: { name: ['facet', 'name', 'name_norm'], ai_hint: ['ai_hint'], sort: ['sort'] },
    parents: [],
  },
  {
    name: 'frames',
    key: ['id'],
    fixed: ['board_id', 'created_at'],
    fields: { title: ['title'], rect: ['x', 'y', 'w', 'h'], z: ['z'], updated_at: ['updated_at'] },
    parents: [{ column: 'board_id', table: 'boards', whenMissing: 'skip' }],
  },
  {
    name: 'placements',
    key: ['board_id', 'item_id'],
    fixed: ['added_at'],
    fields: {
      rect: ['x', 'y', 'w', 'h'],
      z: ['z'],
      frame_id: ['frame_id'],
      crop: ['crop_x', 'crop_y'],
      parent_id: ['parent_id'],
    },
    parents: [
      { column: 'board_id', table: 'boards', whenMissing: 'skip' },
      { column: 'item_id', table: 'items', whenMissing: 'skip' },
      { column: 'frame_id', table: 'frames', whenMissing: 'null' },
      { column: 'parent_id', table: 'items', whenMissing: 'null' },
    ],
  },
  {
    name: 'item_terms',
    key: ['item_id', 'term_id'],
    fixed: ['via', 'added_at'],
    fields: {},
    parents: [
      { column: 'item_id', table: 'items', whenMissing: 'skip' },
      { column: 'term_id', table: 'terms', whenMissing: 'skip' },
    ],
  },
  {
    name: 'manual_connections',
    key: ['id'],
    fixed: ['from_id', 'to_id', 'created_at'],
    fields: { label: ['label'] },
    parents: [
      { column: 'from_id', table: 'items', whenMissing: 'skip' },
      { column: 'to_id', table: 'items', whenMissing: 'skip' },
    ],
  },
  {
    name: 'saved_filters',
    key: ['id'],
    fixed: ['created_at'],
    fields: { name: ['name'], filter: ['filter'], sort: ['sort'] },
    parents: [],
  },
  {
    name: 'font_files',
    key: ['id'],
    fixed: ['created_at'],
    fields: {
      item_id: ['item_id'],
      file: ['file_name', 'file_hash', 'file_size', 'mime'],
      style: ['style_name', 'weight', 'italic', 'axes', 'instances', 'meta'],
      sort: ['sort'],
      status: ['status'],
      deleted_at: ['deleted_at'],
    },
    parents: [{ column: 'item_id', table: 'items', whenMissing: 'skip' }],
  },
];

export const TABLE_BY_NAME = new Map(SYNC_TABLES.map((t) => [t.name, t]));

/** The part of `meta.settings` that belongs to the library, not to one computer. Synced as if it
 * were a table: key = the setting's name, one field called `value`. */
export const SETTINGS_TABLE = 'settings';
export const SHARED_SETTINGS = [
  'likedColors',
  'fontPreviewText',
  'snapping',
  'seriesTemplates',
  'inkColors',
  'sharedWithClaude',
];

/** The pseudo-field that says whether the row itself exists. */
export const ROW = '*';
const KEY_SEPARATOR = '|'; // never in a ULID

export function joinKey(parts: string[]): string {
  return parts.join(KEY_SEPARATOR);
}
export function splitKey(pk: string): string[] {
  return pk.split(KEY_SEPARATOR);
}
export function keySql(table: SyncTable, prefix: string): string {
  return table.key.map((c) => `${prefix}${c}`).join(` || '${KEY_SEPARATOR}' || `);
}
export function fieldColumns(table: SyncTable): string[] {
  return Object.values(table.fields).flat();
}
export function allColumns(table: SyncTable): string[] {
  return [...table.key, ...table.fixed, ...fieldColumns(table)];
}

// ------------------------------------------------------------------------------ Triggers

const CAPTURING = '(SELECT capture FROM sync_state) = 1';
/** The clock moves forward on every change, also when the computer's own clock was set back. */
const TICK =
  "UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));";
/** One number per change: milliseconds, then the device, so no two devices ever share one. */
const CLOCK = '(SELECT last_ms * 1000 + device_num FROM sync_state)';

function rowTrigger(table: SyncTable, event: 'INSERT' | 'DELETE'): string {
  const gone = event === 'DELETE' ? 1 : 0;
  const pk = keySql(table, event === 'DELETE' ? 'OLD.' : 'NEW.');
  return `CREATE TRIGGER sync_${table.name}_${event.toLowerCase()} AFTER ${event} ON ${table.name}
WHEN ${CAPTURING} BEGIN
  ${TICK}
  DELETE FROM sync_fields WHERE tbl = '${table.name}' AND pk = ${pk};
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('${table.name}', ${pk}, '${ROW}', ${CLOCK}, 1, ${gone});
END;`;
}

function updateTrigger(table: SyncTable): string {
  const changes = Object.entries(table.fields).map(([field, columns]) => {
    const differs = columns.map((c) => `NEW.${c} IS NOT OLD.${c}`).join(' OR ');
    return `    SELECT '${field}' AS field WHERE ${differs}`;
  });
  return `CREATE TRIGGER sync_${table.name}_update AFTER UPDATE OF ${fieldColumns(table).join(', ')} ON ${table.name}
WHEN ${CAPTURING} BEGIN
  ${TICK}
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT '${table.name}', ${keySql(table, 'NEW.')}, field, ${CLOCK}, 1 FROM (
${changes.join(' UNION ALL\n')}
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;`;
}

function settingsTrigger(event: 'INSERT' | 'UPDATE'): string {
  const changes = SHARED_SETTINGS.map((key) => {
    const was = event === 'UPDATE' ? `json_extract(OLD.value, '$.${key}')` : 'NULL';
    return `    SELECT '${key}' AS pk WHERE json_extract(NEW.value, '$.${key}') IS NOT ${was}`;
  });
  return `CREATE TRIGGER sync_settings_${event.toLowerCase()} AFTER ${event} ON meta
WHEN NEW.key = 'settings' AND ${CAPTURING} BEGIN
  ${TICK}
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT '${SETTINGS_TABLE}', pk, 'value', ${CLOCK}, 1 FROM (
${changes.join(' UNION ALL\n')}
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;`;
}

/** The change-capture triggers, as they appear in the newest migration that has them (a test compares the two). */
export function triggersSql(): string {
  return [
    ...SYNC_TABLES.flatMap((t) => [
      rowTrigger(t, 'INSERT'),
      ...(fieldColumns(t).length > 0 ? [updateTrigger(t)] : []),
      rowTrigger(t, 'DELETE'),
    ]),
    settingsTrigger('INSERT'),
    settingsTrigger('UPDATE'),
  ].join('\n\n');
}
