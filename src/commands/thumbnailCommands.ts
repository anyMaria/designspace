import type { Platform } from '@/platform/types';
import type { VideoLook } from '@/lib/videoFrame';
import { useLibraryStore } from '@/state/libraryStore';
import type { Command } from './types';

export type Thumbnail = VideoLook & {
  /** The picture it was made from, when that is a file in the library folder. */
  coverPath: string | null;
};

async function cached(platform: Platform, key: string, version: number): Promise<ArrayBuffer> {
  const res = await fetch(platform.cache.url(key, version));
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${key}`);
  return res.arrayBuffer();
}

/** Another thumbnail for a video: a moment of it, or a picture (docs/PATCH_4_PLAN.md, part 5). The
 * thumbnail is what syncs, so it can be chosen on any device. */
export function createSetThumbnailCommand(
  platform: Platform,
  itemId: string,
  thumbnail: Thumbnail,
): Command {
  let before: Thumbnail | null = null;

  async function show(look: Thumbnail): Promise<void> {
    await platform.cache.put(`t128/${itemId}`, new Uint8Array(look.t128));
    await platform.cache.put(`t512/${itemId}`, new Uint8Array(look.t512));
    const now = new Date().toISOString();
    await platform.db.execute(
      `UPDATE items SET poster_ms = ?, cover_path = ?, palette = ?, color_families = ?,
         thumb_v = thumb_v + 1, updated_at = ? WHERE id = ?`,
      [
        look.posterMs,
        look.coverPath,
        JSON.stringify(look.palette),
        JSON.stringify(look.colorFamilies),
        now,
        itemId,
      ],
    );
    const { items, upsertItem } = useLibraryStore.getState();
    const item = items.get(itemId);
    if (!item) return;
    const { posterMs, coverPath, palette, colorFamilies } = look;
    upsertItem({
      ...item,
      posterMs,
      coverPath,
      palette,
      colorFamilies,
      thumbV: (item.thumbV ?? 0) + 1, // up again on undo, so no old address of it is reused
      updatedAt: now,
    });
  }

  return {
    label: 'Change thumbnail',
    do: async () => {
      const item = useLibraryStore.getState().items.get(itemId);
      if (!item) return;
      const version = item.thumbV ?? 0;
      before ??= {
        t128: await cached(platform, `t128/${itemId}`, version),
        t512: await cached(platform, `t512/${itemId}`, version),
        posterMs: item.posterMs ?? 0,
        coverPath: item.coverPath ?? null,
        palette: item.palette ?? [],
        colorFamilies: item.colorFamilies ?? [],
      };
      await show(thumbnail);
    },
    undo: async () => {
      if (before) await show(before);
    },
  };
}
