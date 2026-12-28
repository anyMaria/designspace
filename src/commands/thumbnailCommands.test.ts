import { beforeEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { dbPlatform, type DbPlatform } from '@/test/dbPlatform';
import { createSetThumbnailCommand } from './thumbnailCommands';

let db: DbPlatform;
const bytes = (n: number): ArrayBuffer => new Uint8Array([n]).buffer;

beforeEach(async () => {
  db = await dbPlatform();
  db.run(
    `INSERT INTO items (id, kind, title, file_path, poster_ms, thumb_v, status, created_at, updated_at)
     VALUES ('v', 'video', 'Clip', 'media/clip.mp4', 500, 3, 'ok', 'now', 'now')`,
  );
  db.open('lib');
  useLibraryStore.setState((s) => {
    const items = new Map(s.items);
    const item = items.get('v');
    if (item) items.set('v', { ...item, posterMs: 500, thumbV: 3 });
    return { items };
  });
});

it('puts another thumbnail on a video, and undo brings the old one back under a new version', async () => {
  const put = vi.fn(() => Promise.resolve());
  db.platform.cache = {
    ...db.platform.cache,
    put,
    url: (key: string, v?: number) => `${key}?v=${v}`,
  };
  const fetched = vi.fn(() => Promise.resolve(new Response(bytes(1))));
  vi.stubGlobal('fetch', fetched);
  const command = createSetThumbnailCommand(db.platform, 'v', {
    posterMs: 9000,
    coverPath: null,
    t128: bytes(2),
    t512: bytes(2),
    palette: [{ hex: '#ff0000', weight: 1 }],
    colorFamilies: ['red'],
  });
  const row = () => db.select('SELECT poster_ms, thumb_v, color_families FROM items')[0];

  await command.do();
  expect(put).toHaveBeenCalledWith('t512/v', new Uint8Array([2]));
  expect(row()).toEqual({ poster_ms: 9000, thumb_v: 4, color_families: '["red"]' });
  expect(useLibraryStore.getState().items.get('v')).toMatchObject({ posterMs: 9000, thumbV: 4 });

  await command.undo();
  expect(put).toHaveBeenLastCalledWith('t512/v', new Uint8Array([1]));
  expect(row()).toMatchObject({ poster_ms: 500, thumb_v: 5 });

  await command.do(); // redo reads no old thumbnail again
  expect(fetched).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});
