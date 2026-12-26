-- 006_sync.sql: phone and iPad sync (docs/SYNC_PLAN.md). Notes which fields changed and when, so
-- devices can merge their changes. Nothing is noted, and nothing leaves the computer, until sync is
-- turned on (`sync_state.capture`). Never edit this file after it ships; add 007_… instead (§5.3).
-- The triggers are written by `triggersSql()` in src/sync/schema.ts; a test keeps the two the same.

-- An item whose lighter copy the owner took off Cloudflare to make room.
ALTER TABLE items ADD COLUMN cloud_skip INTEGER NOT NULL DEFAULT 0;

CREATE TABLE sync_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  capture      INTEGER NOT NULL DEFAULT 0,  -- 1 = note changes (off while merging other devices' changes)
  device_num   INTEGER NOT NULL DEFAULT 0,  -- this device's number, 1 to 999
  last_ms      INTEGER NOT NULL DEFAULT 0,  -- the clock: never goes back
  epoch        TEXT,                        -- which shared library this is; NULL = not synced
  cursor       INTEGER NOT NULL DEFAULT 0,  -- how far this device has read the change log
  snapshot_seq INTEGER NOT NULL DEFAULT 0   -- how far the last uploaded snapshot goes (PC only)
);
INSERT INTO sync_state (id) VALUES (1);

CREATE TABLE sync_fields (
  tbl   TEXT NOT NULL,
  pk    TEXT NOT NULL,                      -- the key's columns joined with |
  field TEXT NOT NULL,                      -- a field of src/sync/schema.ts, or * for the row itself
  clock INTEGER NOT NULL,                   -- when it last changed: ms * 1000 + device number
  dirty INTEGER NOT NULL DEFAULT 0,         -- 1 = other devices don't have this change yet
  gone  INTEGER NOT NULL DEFAULT 0,         -- * only: 1 = the row was deleted
  PRIMARY KEY (tbl, pk, field)
) WITHOUT ROWID;
CREATE INDEX sync_fields_dirty ON sync_fields(tbl) WHERE dirty = 1;

-- Where each original file and its lighter copy are, as far as this device knows.
CREATE TABLE cloud_files (
  hash     TEXT PRIMARY KEY,                -- SHA-256 of the original
  original TEXT NOT NULL,                   -- queued | sent | safe (on the PC, nothing to do)
  light    TEXT NOT NULL,                   -- todo | online | none (can't be made)
  keep     INTEGER NOT NULL DEFAULT 0,      -- "Keep available" on this device
  upload   TEXT,                            -- JSON: an upload in parts that can be picked up again
  tries    INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- The newest preview of each item that is online (or that another device is taking care of).
CREATE TABLE cloud_thumbs (
  item_id  TEXT PRIMARY KEY,
  thumb_v  INTEGER NOT NULL,
  have_v   INTEGER NOT NULL DEFAULT 0,      -- PC only: the version in its own cache
  tries    INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TRIGGER sync_boards_insert AFTER INSERT ON boards
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'boards' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('boards', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_boards_update AFTER UPDATE OF name, source_filter, settings, updated_at, deleted_at ON boards
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'boards', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.name IS NOT OLD.name UNION ALL
    SELECT 'source_filter' AS field WHERE NEW.source_filter IS NOT OLD.source_filter UNION ALL
    SELECT 'settings' AS field WHERE NEW.settings IS NOT OLD.settings UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_boards_delete AFTER DELETE ON boards
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'boards' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('boards', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_items_insert AFTER INSERT ON items
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'items' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('items', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_items_update AFTER UPDATE OF title, artist, why, url, source_url, color, favorite, sorted_at, deleted_at, updated_at, origin_board_id, body, body_text, description, description_text, swatch_colors, font_family_key, font_card, font_collection, font_meta, link_meta, file_name, file_hash, file_size, mime, width, height, palette, color_families, phash, status, duration_ms, poster_ms, page_count, cover_page, thumb_v, cloud_skip ON items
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
    SELECT 'cloud_skip' AS field WHERE NEW.cloud_skip IS NOT OLD.cloud_skip
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_items_delete AFTER DELETE ON items
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'items' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('items', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_terms_insert AFTER INSERT ON terms
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'terms' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('terms', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_terms_update AFTER UPDATE OF facet, name, name_norm, ai_hint, sort ON terms
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'terms', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.facet IS NOT OLD.facet OR NEW.name IS NOT OLD.name OR NEW.name_norm IS NOT OLD.name_norm UNION ALL
    SELECT 'ai_hint' AS field WHERE NEW.ai_hint IS NOT OLD.ai_hint UNION ALL
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_terms_delete AFTER DELETE ON terms
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'terms' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('terms', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_frames_insert AFTER INSERT ON frames
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'frames' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('frames', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_frames_update AFTER UPDATE OF title, x, y, w, h, z, updated_at ON frames
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'frames', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'title' AS field WHERE NEW.title IS NOT OLD.title UNION ALL
    SELECT 'rect' AS field WHERE NEW.x IS NOT OLD.x OR NEW.y IS NOT OLD.y OR NEW.w IS NOT OLD.w OR NEW.h IS NOT OLD.h UNION ALL
    SELECT 'z' AS field WHERE NEW.z IS NOT OLD.z UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_frames_delete AFTER DELETE ON frames
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'frames' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('frames', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_placements_insert AFTER INSERT ON placements
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'placements' AND pk = NEW.board_id || '|' || NEW.item_id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('placements', NEW.board_id || '|' || NEW.item_id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_placements_update AFTER UPDATE OF x, y, w, h, z, frame_id, crop_x, crop_y, parent_id ON placements
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'placements', NEW.board_id || '|' || NEW.item_id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'rect' AS field WHERE NEW.x IS NOT OLD.x OR NEW.y IS NOT OLD.y OR NEW.w IS NOT OLD.w OR NEW.h IS NOT OLD.h UNION ALL
    SELECT 'z' AS field WHERE NEW.z IS NOT OLD.z UNION ALL
    SELECT 'frame_id' AS field WHERE NEW.frame_id IS NOT OLD.frame_id UNION ALL
    SELECT 'crop' AS field WHERE NEW.crop_x IS NOT OLD.crop_x OR NEW.crop_y IS NOT OLD.crop_y UNION ALL
    SELECT 'parent_id' AS field WHERE NEW.parent_id IS NOT OLD.parent_id
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_placements_delete AFTER DELETE ON placements
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'placements' AND pk = OLD.board_id || '|' || OLD.item_id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('placements', OLD.board_id || '|' || OLD.item_id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_item_terms_insert AFTER INSERT ON item_terms
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'item_terms' AND pk = NEW.item_id || '|' || NEW.term_id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('item_terms', NEW.item_id || '|' || NEW.term_id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_item_terms_delete AFTER DELETE ON item_terms
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'item_terms' AND pk = OLD.item_id || '|' || OLD.term_id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('item_terms', OLD.item_id || '|' || OLD.term_id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_manual_connections_insert AFTER INSERT ON manual_connections
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'manual_connections' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('manual_connections', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_manual_connections_update AFTER UPDATE OF label ON manual_connections
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'manual_connections', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'label' AS field WHERE NEW.label IS NOT OLD.label
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_manual_connections_delete AFTER DELETE ON manual_connections
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'manual_connections' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('manual_connections', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_saved_filters_insert AFTER INSERT ON saved_filters
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'saved_filters' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('saved_filters', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_saved_filters_update AFTER UPDATE OF name, filter, sort ON saved_filters
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'saved_filters', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.name IS NOT OLD.name UNION ALL
    SELECT 'filter' AS field WHERE NEW.filter IS NOT OLD.filter UNION ALL
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_saved_filters_delete AFTER DELETE ON saved_filters
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'saved_filters' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('saved_filters', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_font_files_insert AFTER INSERT ON font_files
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'font_files' AND pk = NEW.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('font_files', NEW.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 0);
END;

CREATE TRIGGER sync_font_files_update AFTER UPDATE OF item_id, file_name, file_hash, file_size, mime, style_name, weight, italic, axes, instances, meta, sort, status, deleted_at ON font_files
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'font_files', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'item_id' AS field WHERE NEW.item_id IS NOT OLD.item_id UNION ALL
    SELECT 'file' AS field WHERE NEW.file_name IS NOT OLD.file_name OR NEW.file_hash IS NOT OLD.file_hash OR NEW.file_size IS NOT OLD.file_size OR NEW.mime IS NOT OLD.mime UNION ALL
    SELECT 'style' AS field WHERE NEW.style_name IS NOT OLD.style_name OR NEW.weight IS NOT OLD.weight OR NEW.italic IS NOT OLD.italic OR NEW.axes IS NOT OLD.axes OR NEW.instances IS NOT OLD.instances OR NEW.meta IS NOT OLD.meta UNION ALL
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort UNION ALL
    SELECT 'status' AS field WHERE NEW.status IS NOT OLD.status UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_font_files_delete AFTER DELETE ON font_files
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  DELETE FROM sync_fields WHERE tbl = 'font_files' AND pk = OLD.id;
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty, gone)
    VALUES ('font_files', OLD.id, '*', (SELECT last_ms * 1000 + device_num FROM sync_state), 1, 1);
END;

CREATE TRIGGER sync_settings_insert AFTER INSERT ON meta
WHEN NEW.key = 'settings' AND (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'settings', pk, 'value', (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'likedColors' AS pk WHERE json_extract(NEW.value, '$.likedColors') IS NOT NULL UNION ALL
    SELECT 'fontPreviewText' AS pk WHERE json_extract(NEW.value, '$.fontPreviewText') IS NOT NULL UNION ALL
    SELECT 'snapping' AS pk WHERE json_extract(NEW.value, '$.snapping') IS NOT NULL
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
    SELECT 'snapping' AS pk WHERE json_extract(NEW.value, '$.snapping') IS NOT json_extract(OLD.value, '$.snapping')
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;
