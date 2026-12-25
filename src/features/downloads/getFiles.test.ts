import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadedFile, JDownloaderBackend, JdStatus } from '@/platform/types';
import { useHistoryStore } from '@/commands/history';
import { useDownloadStore } from '@/state/downloadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { useUiStore } from '@/state/uiStore';
import { dbPlatform, type DbPlatform } from '@/test/dbPlatform';

const queue = { getIngestQueue: () => ({ enqueue: vi.fn() }) };
vi.mock('@/workers/ingestQueue', () => ({ ...queue, CURRENT_DERIVED_V: 1 }));
vi.mock('@/workers/videoIngestQueue', () => ({ getVideoIngestQueue: queue.getIngestQueue }));
vi.mock('@/workers/pdfIngestQueue', () => ({ getPdfIngestQueue: queue.getIngestQueue }));
vi.mock('@/workers/fontIngestQueue', () => ({ getFontIngestQueue: queue.getIngestQueue }));
const { filesFromPage, getFiles, getFilesOfNewLink } = await import('./getFiles');

const file = (name: string, more: Partial<DownloadedFile> = {}): DownloadedFile => ({
  name,
  relPath: `media/${name}`,
  hash: name,
  size: 1,
  mime: 'video/mp4',
  ...more,
});

function jdownloader(phases: (JdStatus['phase'] | 'lost')[], files = [file('clip.mp4')]) {
  let i = 0;
  return {
    status: vi.fn(() => {
      const phase = phases[Math.min(i++, phases.length - 1)];
      if (phase === 'lost') return Promise.reject(new Error('lost'));
      return Promise.resolve({ phase, loaded: phase === 'downloading' ? i : 0, total: 100 });
    }),
    add: vi.fn(() => Promise.resolve()),
    start: vi.fn(() => Promise.resolve()),
    collect: vi.fn(() => Promise.resolve(files)),
    forget: vi.fn(() => Promise.resolve()),
  } satisfies Partial<JDownloaderBackend>;
}
type FakeJd = ReturnType<typeof jdownloader>;

let db: DbPlatform;
const POST = 'https://www.instagram.com/reel/DAbc/';

function addLink(board: string, url = POST): void {
  db.run(
    `INSERT INTO items (id, kind, title, url, why, favorite, origin_board_id, link_meta, status,
       created_at, updated_at)
     VALUES ('link', 'link', 'A reel', ?, 'For the hands', 1, ?, ?, 'ok', 'now', 'now')`,
    [
      url,
      board === 'lib' ? null : board,
      JSON.stringify({ finalUrl: url, title: 'A reel', description: 'Step one\nStep two' }),
    ],
  );
  db.run(
    `INSERT INTO placements (board_id, item_id, x, y, w, h, z, added_at)
     VALUES (?, 'link', 1000, 500, 320, 180, 3, 'now')`,
    [board],
  );
  db.open(board);
}

const alive = () => db.select('SELECT * FROM items WHERE deleted_at IS NULL ORDER BY title');

beforeEach(async () => {
  db = await dbPlatform();
  useHistoryStore.setState({ past: [], future: [] });
  useDownloadStore.setState({ downloads: new Map() });
  useToastStore.setState({ toasts: [] });
  useSettingsStore.setState({ offlineMode: false });
  useUiStore.setState({ jdownloader: true, jdHintShown: false });
});

describe('waiting for JDownloader', () => {
  const now = (): Promise<void> => Promise.resolve();
  const run = (jd: FakeJd) => {
    useDownloadStore.getState().set('job', { host: 'x', progress: null });
    return filesFromPage(jd as unknown as JDownloaderBackend, 'job', POST, vi.fn(), now);
  };

  it('hands over the page, waits and collects, then clears up', async () => {
    const jd = jdownloader(['empty', 'searching', 'lost', 'found', 'downloading', 'finished']);
    expect(await run(jd)).toHaveLength(1);
    expect(jd.add).toHaveBeenCalledWith('job', POST);
    expect(jd.start).not.toHaveBeenCalled();
    expect(jd.forget).toHaveBeenCalledWith('job');
  });

  it('goes on with a download that was running before a restart', async () => {
    const jd = jdownloader(['downloading', 'downloading', 'finished']);
    await run(jd);
    expect(jd.add).not.toHaveBeenCalled();
  });

  it('starts what JDownloader keeps waiting, and gives up when that leads nowhere', async () => {
    const jd = jdownloader(['empty', 'found']);
    await expect(run(jd)).rejects.toMatchObject({ reason: 'nothing' });
    expect(jd.start).toHaveBeenCalledTimes(1);
    expect(jd.forget).toHaveBeenCalled();
  });

  it('gives up when JDownloader is gone', async () => {
    await expect(run(jdownloader(['searching', 'lost']))).rejects.toThrow('lost');
  });
});

describe('a link that becomes its files', () => {
  const file1 = file('one.jpg', { mime: 'image/jpeg' });

  it('hands everything it had to the video, in its place, in one undo step', async () => {
    addLink('b');
    db.run(
      `INSERT INTO terms (id, facet, name, name_norm, created_at) VALUES ('t', 'tag', 'Hands', 'hands', 'now')`,
    );
    db.run(`INSERT INTO item_terms (item_id, term_id, added_at) VALUES ('link', 't', 'now')`);
    db.platform.net = {
      linkMeta: vi.fn(),
      enabled: () => true,
      downloadFile: () => Promise.resolve(file('clip.mp4')),
    };
    db.run(`UPDATE items SET url = 'https://example.com/clip.mp4' WHERE id = 'link'`);
    db.open('b');
    await getFiles(db.platform, 'link');

    const [video, ...others] = alive();
    expect(others).toEqual([]);
    expect(video).toMatchObject({
      kind: 'video',
      title: 'A reel',
      why: 'For the hands',
      favorite: 1,
      origin_board_id: 'b',
      source_url: 'https://example.com/clip.mp4',
      description_text: 'Step one\nStep two',
    });
    expect(db.select('SELECT term_id FROM item_terms WHERE item_id = ?', [video.id])).toHaveLength(
      1,
    );
    const place = useLibraryStore.getState().placements.get(video.id as string);
    expect(place).toMatchObject({ boardId: 'b', x: 1000, y: 430 }); // centred on the link's card
    expect(useDownloadStore.getState().downloads.size).toBe(0);

    await useHistoryStore.getState().undo();
    expect(alive().map((r) => r.id)).toEqual(['link']);
  });

  it('puts every picture of a post side by side, in order', async () => {
    vi.useFakeTimers();
    addLink('lib');
    const jd = jdownloader(['empty', 'finished'], [file1, file('two.jpg'), file('sound.mp3')]);
    db.platform.net = { linkMeta: vi.fn(), enabled: () => true, jd: jd as never };
    const done = getFilesOfNewLink(db.platform, 'link');
    await vi.runAllTimersAsync();
    await done;
    vi.useRealTimers();
    expect(alive().map((r) => r.title)).toEqual(['A reel (1/2)', 'A reel (2/2)']);
    const { placements } = useLibraryStore.getState();
    const [a, b] = alive().map((r) => placements.get(r.id as string)!);
    expect(a.y).toBe(b.y);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.w);
  });

  it('stays when nothing can be had, and says so', async () => {
    addLink('lib', 'https://example.com/clip.mp4');
    db.platform.net = {
      linkMeta: vi.fn(),
      enabled: () => true,
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- how Rust's errors arrive
      downloadFile: () => Promise.reject({ code: 'too_large', message: '' }),
    };
    await getFiles(db.platform, 'link');
    expect(alive().map((r) => r.id)).toEqual(['link']);
    expect(JSON.parse(String(alive()[0].link_meta))).toMatchObject({ files: 'failed' });
    expect(useToastStore.getState().toasts[0].message).toContain('larger than 4 GB');
  });

  it('tells once that JDownloader could help, and does nothing in Offline mode', async () => {
    addLink('lib');
    useUiStore.setState({ jdownloader: false });
    const jd = jdownloader(['empty']);
    db.platform.net = { linkMeta: vi.fn(), enabled: () => true, jd: jd as never };
    await getFilesOfNewLink(db.platform, 'link');
    await getFilesOfNewLink(db.platform, 'link');
    expect(useToastStore.getState().toasts).toHaveLength(1);
    useUiStore.setState({ jdownloader: true });
    useSettingsStore.setState({ offlineMode: true });
    await getFilesOfNewLink(db.platform, 'link');
    expect(jd.status).not.toHaveBeenCalled();
  });
});
