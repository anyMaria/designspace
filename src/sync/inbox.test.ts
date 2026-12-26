import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Platform } from '@/platform/types';
import { platformDb } from '@/test/syncDevices';
import { migratedDb } from '@/test/migratedDb';
import { installGate } from './gate';
import { addText } from './inbox';
import { reloadStores } from './refresh';

const enrichNewLink = vi.hoisted(() => vi.fn());
vi.mock('@/features/import/importLink', () => ({ enrichNewLink }));

let platform: Platform;
beforeEach(async () => {
  enrichNewLink.mockClear();
  platform = installGate({
    db: platformDb(await migratedDb()),
    net: { enabled: () => true },
  } as unknown as Platform);
  await platform.db.execute(
    "INSERT INTO boards (id, kind, name, created_at, updated_at) VALUES ('LIB', 'library', '', '', '')",
  );
  await reloadStores(platform);
});
const urls = async () =>
  (await platform.db.select("SELECT url FROM items WHERE kind = 'link' ORDER BY id")).map(
    (r) => r.url,
  );

describe('what is sent from other apps', () => {
  it('keeps the address without what follows who shared it, and gets its video', async () => {
    await addText(platform, 'Look at this! https://www.tiktok.com/@a/video/1?_r=1&_t=x&lang=en');
    expect(await urls()).toEqual(['https://www.tiktok.com/@a/video/1?lang=en']);
    expect(enrichNewLink).toHaveBeenCalledOnce();
  });

  it('adds nothing twice, also when the video was made already', async () => {
    await addText(platform, 'https://www.instagram.com/reel/abc/?igsh=1');
    await addText(platform, 'https://instagram.com/reel/abc?igsh=2');
    await platform.db.execute(
      "INSERT INTO items (id, kind, source_url, created_at, updated_at) VALUES ('V', 'video', 'https://www.instagram.com/reel/xyz/', '', '')",
    );
    await addText(platform, 'https://www.instagram.com/reel/xyz/?igsh=3');
    expect(await urls()).toEqual(['https://www.instagram.com/reel/abc/']);
  });

  it('makes an item of each of several links, and a note of words', async () => {
    await addText(platform, 'https://a.test/1\nhttps://a.test/2');
    await addText(platform, 'Remember the poster');
    expect(await urls()).toEqual(['https://a.test/1', 'https://a.test/2']);
    expect(await platform.db.select("SELECT body_text FROM items WHERE kind = 'note'")).toEqual([
      { body_text: 'Remember the poster' },
    ]);
  });
});
