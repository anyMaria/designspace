-- Notebooks have covers: an emoji and a picture besides the colour. Pages have an emoji.
-- Written by `triggersSql()` in src/sync/schema.ts, which a test compares with this file.

ALTER TABLE notebooks ADD COLUMN icon TEXT;
-- An item. Not a reference: the notebook can arrive on another device before its picture does.
ALTER TABLE notebooks ADD COLUMN cover_id TEXT;
ALTER TABLE items ADD COLUMN icon TEXT;

DROP TRIGGER sync_notebooks_update;
DROP TRIGGER sync_items_update;

CREATE TRIGGER sync_notebooks_update AFTER UPDATE OF name, color, icon, cover_id, sort, updated_at, deleted_at ON notebooks
WHEN (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'notebooks', NEW.id, field, (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'name' AS field WHERE NEW.name IS NOT OLD.name UNION ALL
    SELECT 'color' AS field WHERE NEW.color IS NOT OLD.color UNION ALL
    SELECT 'icon' AS field WHERE NEW.icon IS NOT OLD.icon UNION ALL
    SELECT 'cover_id' AS field WHERE NEW.cover_id IS NOT OLD.cover_id UNION ALL
    SELECT 'sort' AS field WHERE NEW.sort IS NOT OLD.sort UNION ALL
    SELECT 'updated_at' AS field WHERE NEW.updated_at IS NOT OLD.updated_at UNION ALL
    SELECT 'deleted_at' AS field WHERE NEW.deleted_at IS NOT OLD.deleted_at
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;

CREATE TRIGGER sync_items_update AFTER UPDATE OF title, artist, why, url, source_url, color, favorite, sorted_at, deleted_at, updated_at, origin_board_id, body, body_text, description, description_text, swatch_colors, font_family_key, font_card, font_collection, font_meta, link_meta, file_name, file_hash, file_size, mime, width, height, palette, color_families, phash, status, duration_ms, poster_ms, page_count, cover_page, thumb_v, cloud_skip, part_id, notebook_id, page_sort, icon ON items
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
    SELECT 'page_sort' AS field WHERE NEW.page_sort IS NOT OLD.page_sort UNION ALL
    SELECT 'icon' AS field WHERE NEW.icon IS NOT OLD.icon
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;
