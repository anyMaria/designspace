-- Which notebooks and mood boards are shared with Claude (docs/CLAUDE_PLAN.md) is a setting that every
-- device shares.
-- Written by `triggersSql()` in src/sync/schema.ts, which a test compares with this file.

DROP TRIGGER sync_settings_insert;
DROP TRIGGER sync_settings_update;

CREATE TRIGGER sync_settings_insert AFTER INSERT ON meta
WHEN NEW.key = 'settings' AND (SELECT capture FROM sync_state) = 1 BEGIN
  UPDATE sync_state SET last_ms = MAX(last_ms + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  INSERT INTO sync_fields (tbl, pk, field, clock, dirty)
    SELECT 'settings', pk, 'value', (SELECT last_ms * 1000 + device_num FROM sync_state), 1 FROM (
    SELECT 'likedColors' AS pk WHERE json_extract(NEW.value, '$.likedColors') IS NOT NULL UNION ALL
    SELECT 'fontPreviewText' AS pk WHERE json_extract(NEW.value, '$.fontPreviewText') IS NOT NULL UNION ALL
    SELECT 'snapping' AS pk WHERE json_extract(NEW.value, '$.snapping') IS NOT NULL UNION ALL
    SELECT 'seriesTemplates' AS pk WHERE json_extract(NEW.value, '$.seriesTemplates') IS NOT NULL UNION ALL
    SELECT 'inkColors' AS pk WHERE json_extract(NEW.value, '$.inkColors') IS NOT NULL UNION ALL
    SELECT 'sharedWithClaude' AS pk WHERE json_extract(NEW.value, '$.sharedWithClaude') IS NOT NULL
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
    SELECT 'seriesTemplates' AS pk WHERE json_extract(NEW.value, '$.seriesTemplates') IS NOT json_extract(OLD.value, '$.seriesTemplates') UNION ALL
    SELECT 'inkColors' AS pk WHERE json_extract(NEW.value, '$.inkColors') IS NOT json_extract(OLD.value, '$.inkColors') UNION ALL
    SELECT 'sharedWithClaude' AS pk WHERE json_extract(NEW.value, '$.sharedWithClaude') IS NOT json_extract(OLD.value, '$.sharedWithClaude')
    ) WHERE true
    ON CONFLICT (tbl, pk, field) DO UPDATE SET clock = excluded.clock, dirty = 1;
END;
