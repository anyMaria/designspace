-- 007_playground.sql: series, notebooks and writing on boards (docs/PATCH_4_PLAN.md).
-- Never edit this file after it ships; add 008_… instead (§5.3). The triggers are written by
-- `triggersSql()` in src/sync/schema.ts; a test keeps the two the same.

CREATE TABLE series (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  topic      TEXT NOT NULL DEFAULT '',
  creator    TEXT NOT NULL DEFAULT '',
  template   TEXT NOT NULL,                 -- JSON: the series' own copy of its template
  term_ids   TEXT NOT NULL DEFAULT '[]',    -- JSON: tags that every part gets
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE series_parts (
  id         TEXT PRIMARY KEY,
  series_id  TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  sort       REAL NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  done       INTEGER NOT NULL DEFAULT 0,
  notes      TEXT NOT NULL DEFAULT '{}',    -- JSON: field id -> text
  created_at TEXT NOT NULL
);
CREATE INDEX series_parts_series ON series_parts(series_id);

CREATE TABLE notebooks (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  color      TEXT NOT NULL DEFAULT '',
  sort       REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

-- Lines drawn on a board, with a Pencil, a finger or the mouse.
CREATE TABLE ink (
  id         TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  tool       TEXT NOT NULL,                 -- pen | highlighter
  color      TEXT NOT NULL,
  width      REAL NOT NULL,
  points     TEXT NOT NULL,                 -- JSON: x, y, pressure, x, y, pressure…
  created_at TEXT NOT NULL
);
CREATE INDEX ink_board ON ink(board_id);

ALTER TABLE items ADD COLUMN part_id TEXT REFERENCES series_parts(id) ON DELETE SET NULL;
-- A note with a notebook is a page of it; any other item with one is only on its pages.
ALTER TABLE items ADD COLUMN notebook_id TEXT REFERENCES notebooks(id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN page_sort REAL;
CREATE INDEX items_part ON items(part_id);
CREATE INDEX items_notebook ON items(notebook_id);

DROP TRIGGER sync_items_update;
DROP TRIGGER sync_settings_insert;
DROP TRIGGER sync_settings_update;

CREATE TRIGGER sync_series_insert AFTER INSERT ON series
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'series' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('series', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_series_update AFTER UPDATE OF name, topic, creator, template, term_ids, updated_at, deleted_at ON series
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'series', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.name IS NOT OLD.name UNION ALL
    SELECT 'topic' AS field WHERE NEW.topic IS NOT OLD.topic UNION ALL
    SELECT 'creator' AS field WHERE NEW.creator IS NOT OLD.creator UNION ALL
    SELECT 'template' AS field WHERE NEW.template IS NOT OLD.template UNION ALL
    SELECT 'term_ids' AS field WHERE NEW.term_ids IS NOT OLD.term_ids UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_series_delete AFTER DELETE ON series
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'series' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('series', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_series_parts_insert AFTER INSERT ON series_parts
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'series_parts' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('series_parts', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_series_parts_update AFTER UPDATE OF sort, title, done, notes ON series_parts
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'series_parts', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort UNION ALL
    SELECT 'title' AS field WHERE NEW.title IS NOT OLD.title UNION ALL
    SELECT 'done' AS field WHERE NEW.done IS NOT OLD.done UNION ALL
    SELECT 'notes' AS field WHERE NEW.notes IS NOT OLD.notes
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_series_parts_delete AFTER DELETE ON series_parts
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'series_parts' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('series_parts', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_notebooks_insert AFTER INSERT ON notebooks
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'notebooks' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('notebooks', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_notebooks_update AFTER UPDATE OF name, color, sort, updated_at, deleted_at ON notebooks
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'notebooks', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.name IS NOT OLD.name UNION ALL
    SELECT 'color' AS field WHERE NEW.color IS NOT OLD.color UNION ALL
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_notebooks_delete AFTER DELETE ON notebooks
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'notebooks' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('notebooks', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_ink_insert AFTER INSERT ON ink
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'ink' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('ink', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_ink_update AFTER UPDATE OF tool, color, width, points ON ink
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'ink', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'stroke' AS field WHERE NEW.tool IS NOT OLD.tool OR NEW.color IS NOT OLD.color OR NEW.width IS NOT OLD.width OR NEW.points IS NOT OLD.points
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_ink_delete AFTER DELETE ON ink
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'ink' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('ink', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_items_update AFTER UPDATE OF title, artist, why, url, source_url, color, favorite, sorted_at, deleted_at, updated_at, origin_board_id, body, body_text, description, description_text, swatch_colors, font_family_key, font_card, font_collection, font_meta, link_meta, file_name, file_hash, file_size, mime, width, height, palette, color_families, phash, status, duration_ms, poster_ms, page_count, cover_page, thumb_v, cloud_skip, part_id, notebook_id, page_sort ON items
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'items', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'title' AS field WHERE NEW.title IS NOT OLD.title UNION ALL
    SELECT 'artist' AS field WHERE NEW.artist IS NOT OLD.artist UNION ALL
    SELECT 'why' AS field WHERE NEW.why IS NOT OLD.why UNION ALL
    SELECT 'url' AS field WHERE NEW.url IS NOT OLD.url UNION ALL
    SELECT 'source_url' AS field WHERE NEW.source_url IS NOT OLD.source_url UNION ALL
    SELECT 'color' AS field WHERE NEW.color IS NOT OLD.color UNION ALL
    SELECT 'favorite' AS field WHERE NEW.favorite IS NOT OLD.favorite UNION ALL
    SELECT 'sorted_at' AS field WHERE NEW.sorted_at IS NOT OLD.sorted_at UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at UNION ALL
    SELECT 'origin_board_id' AS field WHERE NEW.origin_board_id IS NOT OLD.origin_board_id UNION ALL
    SELECT 'body' AS field WHERE NEW.body IS NOT OLD.body OR NEW.body_text IS NOT OLD.body_text UNION ALL
    SELECT 'description' AS field WHERE NEW.description IS NOT OLD.description OR NEW.description_text IS NOT OLD.description_text UNION ALL
    SELECT 'swatch_colors' AS field WHERE NEW.swatch_colors IS NOT OLD.swatch_colors UNION ALL
    SELECT 'font_family_key' AS field WHERE NEW.font_family_key IS NOT OLD.font_family_key UNION ALL
    SELECT 'font_card' AS field WHERE NEW.font_card IS NOT OLD.font_card UNION ALL
    SELECT 'font_collection' AS field WHERE NEW.font_collection IS NOT OLD.font_collection UNION ALL
    SELECT 'font_meta' AS field WHERE NEW.font_meta IS NOT OLD.font_meta UNION ALL
    SELECT 'link_meta' AS field WHERE NEW.link_meta IS NOT OLD.link_meta UNION ALL
    SELECT 'file' AS field WHERE NEW.file_name IS NOT OLD.file_name OR NEW.file_hash IS NOT OLD.file_hash OR NEW.file_size IS NOT OLD.file_size UNION ALL
    SELECT 'derived' AS field WHERE NEW.mime IS NOT OLD.mime OR NEW.width IS NOT OLD.width OR NEW.height IS NOT OLD.height OR NEW.palette IS NOT OLD.palette OR NEW.color_families IS NOT OLD.color_families OR NEW.phash IS NOT OLD.phash OR NEW.status IS NOT OLD.status UNION ALL
    SELECT 'video' AS field WHERE NEW.duration_ms IS NOT OLD.duration_ms OR NEW.poster_ms IS NOT OLD.poster_ms UNION ALL
    SELECT 'pdf' AS field WHERE NEW.page_count IS NOT OLD.page_count OR NEW.cover_page IS NOT OLD.cover_page UNION ALL
    SELECT 'thumb_v' AS field WHERE NEW.thumb_v IS NOT OLD.thumb_v UNION ALL
    SELECT 'cloud_skip' AS field WHERE NEW.cloud_skip IS NOT OLD.cloud_skip UNION ALL
    SELECT 'part_id' AS field WHERE NEW.part_id IS NOT OLD.part_id UNION ALL
    SELECT 'notebook_id' AS field WHERE NEW.notebook_id IS NOT OLD.notebook_id UNION ALL
    SELECT 'page_sort' AS field WHERE NEW.page_sort IS NOT OLD.page_sort
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_settings_insert AFTER INSERT ON meta
WHEN NEW.key = 'settings' AND (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'settings', pk, 'value', (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'likedColors' AS pk WHERE json_extract(NEW.value, '$.likedColors') IS NOT NULL UNION ALL
    SELECT 'fontPreviewText' AS pk WHERE json_extract(NEW.value, '$.fontPreviewText') IS NOT NULL UNION ALL
    SELECT 'snapping' AS pk WHERE json_extract(NEW.value, '$.snapping') IS NOT NULL UNION ALL
    SELECT 'seriesTemplates' AS pk WHERE json_extract(NEW.value, '$.seriesTemplates') IS NOT NULL
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_settings_update AFTER UPDATE ON meta
WHEN NEW.key = 'settings' AND (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'settings', pk, 'value', (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'likedColors' AS pk WHERE json_extract(NEW.value, '$.likedColors') IS NOT json_extract(OLD.value, '$.likedColors') UNION ALL
    SELECT 'fontPreviewText' AS pk WHERE json_extract(NEW.value, '$.fontPreviewText') IS NOT json_extract(OLD.value, '$.fontPreviewText') UNION ALL
    SELECT 'snapping' AS pk WHERE json_extract(NEW.value, '$.snapping') IS NOT json_extract(OLD.value, '$.snapping') UNION ALL
    SELECT 'seriesTemplates' AS pk WHERE json_extract(NEW.value, '$.seriesTemplates') IS NOT json_extract(OLD.value, '$.seriesTemplates')
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;
