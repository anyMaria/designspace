import { beforeEach, describe, expect, it } from 'vitest';
import { useHistoryStore } from '@/commands/history';
import { useLibraryStore } from '@/state/libraryStore';
import { useToastStore } from '@/state/toastStore';
import { dbPlatform, type DbPlatform } from '@/test/dbPlatform';
import { planIconRepair, putPageIconsRight } from './pageIcons';

const PAGE = 'https://example.com/article';
const image = (id: string, side: number) => ({ id, kind: 'image', width: side, height: side });

describe('what to put right', () => {
  it('brings the link back when only icons are left of it', () => {
    const files = [image('a', 32), image('b', 180)];
    expect(planIconRepair([{ id: 'l', url: PAGE, files }])).toEqual({
      restore: ['l'],
      trash: ['a', 'b'],
    });
  });
  it('only clears the icons beside a real picture', () => {
    const files = [image('a', 32), image('b', 1080)];
    expect(planIconRepair([{ id: 'l', url: PAGE, files }])).toEqual({ restore: [], trash: ['a'] });
  });
  it('leaves real pictures and videos alone, and what has no size yet', () => {
    const unknown = { id: 'c', kind: 'image', width: null, height: null };
    const files = [image('b', 1080), { ...unknown }];
    expect(planIconRepair([{ id: 'l', url: PAGE, files }]).trash).toEqual([]);
  });
  it('does not take the preview picture of a video for the video', () => {
    const url = 'https://www.youtube.com/watch?v=abc';
    expect(planIconRepair([{ id: 'l', url, files: [image('a', 1280)] }]).restore).toEqual(['l']);
    const both = [image('a', 1280), { id: 'v', kind: 'video', width: 1920, height: 1080 }];
    expect(planIconRepair([{ id: 'l', url, files: both }]).trash).toEqual([]);
  });
  it('brings back one link per address', () => {
    const files = [image('a', 32)];
    const plan = planIconRepair([
      { id: 'new', url: PAGE, files },
      { id: 'old', url: PAGE, files },
    ]);
    expect(plan).toEqual({ restore: ['new'], trash: ['a'] });
  });
});

describe('in a library', () => {
  let db: DbPlatform;
  const alive = () =>
    db.select('SELECT id FROM items WHERE deleted_at IS NULL ORDER BY id').map((r) => r.id);

  beforeEach(async () => {
    db = await dbPlatform();
    useHistoryStore.setState({ past: [], future: [] });
    useToastStore.setState({ toasts: [] });
    db.run(
      `INSERT INTO items (id, kind, title, url, status, link_meta, created_at, updated_at, deleted_at)
       VALUES ('link', 'link', 'An article', ?, 'ok', '{"files":"wanted","title":"An article"}',
               'now', 'now', 'now')`,
      [PAGE],
    );
    db.run(
      `INSERT INTO items (id, kind, title, source_url, width, height, status, created_at, updated_at)
       VALUES ('icon', 'image', 'An article', ?, 32, 32, 'ok', 'now', 'now'),
              ('mine', 'image', 'A tiny one of my own', NULL, 32, 32, 'ok', 'now', 'now')`,
      [PAGE],
    );
    for (const id of ['link', 'icon', 'mine'])
      db.run(
        `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
         VALUES ('lib', ?, 5, 6, 320, 180, 1, 'now')`,
        [id],
      );
    db.open('lib');
  });

  it('brings the link back in its place, once, and can be undone', async () => {
    await putPageIconsRight(db.platform);
    expect(alive()).toEqual(['link', 'mine']);
    const { items, placements } = useLibraryStore.getState();
    expect(items.get('link')?.linkMeta).toMatchObject({ title: 'An article', files: 'failed' });
    expect(placements.get('link')).toMatchObject({ x: 5, y: 6 });
    expect(useToastStore.getState().toasts).toHaveLength(1);

    await useHistoryStore.getState().undo();
    expect(alive()).toEqual(['icon', 'mine']);
    await putPageIconsRight(db.platform);
    expect(alive()).toEqual(['icon', 'mine']);
  });
});
