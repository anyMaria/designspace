import type { DbRow, Platform } from '@/platform/types';
import type { Command } from '@/commands/types';
import { createCompositeCommand } from '@/commands/composite';
import { useHistoryStore } from '@/commands/history';
import { createRestoreItemCommand, createTrashCommand } from '@/commands/itemCommands';
import { hasOneVideo, SMALLEST_PICTURE } from '@/lib/linkKinds';
import { parseHttpUrl } from '@/lib/urlDetect';
import { useLibraryStore } from '@/state/libraryStore';
import { useToastStore } from '@/state/toastStore';
import { logger } from '@/lib/logger';
import { en } from '@/i18n/en';

/** Until v0.29.0 a page that JDownloader doesn't know could give its icons ("image, 32 × 32"),
 * which then took the place of the link and its preview. This puts it right, once per library. */

const META_KEY = 'page_icons_v';

interface FileOfLink {
  id: string;
  kind: string;
  width: number | null;
  height: number | null;
}
interface ReplacedLink {
  id: string;
  url: string;
  /** What is in the library now with this address as its source. */
  files: FileOfLink[];
}

export interface IconRepair {
  restore: string[];
  trash: string[];
}

const isIcon = (f: FileOfLink): boolean =>
  f.kind === 'image' && !!f.width && !!f.height && Math.max(f.width, f.height) < SMALLEST_PICTURE;

/** Icons go; so does the lone preview picture of a video. The link comes back when nothing else is
 * left of it. `links`: the one that went last first. */
export function planIconRepair(links: ReplacedLink[]): IconRepair {
  const plan: IconRepair = { restore: [], trash: [] };
  const seen = new Set<string>();
  for (const { id, url, files } of links) {
    if (seen.has(url) || files.length === 0) continue;
    seen.add(url);
    const page = parseHttpUrl(url);
    const onlyPreview =
      page !== null && hasOneVideo(page) && files.every((file) => file.kind === 'image');
    const wrong = onlyPreview ? files : files.filter(isIcon);
    if (wrong.length === 0) continue;
    plan.trash.push(...wrong.map((f) => f.id));
    if (wrong.length === files.length) plan.restore.push(id);
  }
  return plan;
}

/** So that a restart doesn't get the same icons again, and the link says why it is one. */
function createMarkFailedCommand(platform: Platform, ids: string[]): Command {
  let before: DbRow[] = [];
  const write = async (rows: { id: string; meta: string | null }[]): Promise<void> => {
    await platform.db.batch(
      rows.map(({ id, meta }) => ({
        sql: 'UPDATE items SET link_meta = ? WHERE id = ?',
        params: [meta, id],
      })),
    );
  };
  return {
    label: '',
    do: async () => {
      before = await platform.db.select<DbRow>(
        'SELECT id, link_meta FROM items WHERE id IN (SELECT value FROM json_each(?))',
        [JSON.stringify(ids)],
      );
      await write(
        before.map((row) => {
          const meta = JSON.parse(String(row.link_meta ?? '{}')) as Record<string, unknown>;
          const failed = { files: 'failed', filesProblem: { code: 'nothing' } };
          return { id: String(row.id), meta: JSON.stringify({ ...meta, ...failed }) };
        }),
      );
    },
    undo: () =>
      write(before.map((r) => ({ id: String(r.id), meta: r.link_meta as string | null }))),
  };
}

async function findReplaced(platform: Platform): Promise<ReplacedLink[]> {
  const rows = await platform.db.select<DbRow>(
    `SELECT l.id AS link_id, l.url, f.id, f.kind, f.width, f.height
       FROM items l JOIN items f ON f.source_url = l.url
      WHERE l.kind = 'link' AND l.deleted_at IS NOT NULL
        AND f.kind <> 'link' AND f.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM items o
                         WHERE o.kind = 'link' AND o.url = l.url AND o.deleted_at IS NULL)
      ORDER BY l.deleted_at DESC, l.id`,
  );
  const links = new Map<string, ReplacedLink>();
  for (const row of rows) {
    const id = String(row.link_id);
    const link = links.get(id) ?? { id, url: String(row.url), files: [] };
    link.files.push({
      id: String(row.id),
      kind: String(row.kind),
      width: row.width as number | null,
      height: row.height as number | null,
    });
    links.set(id, link);
  }
  return [...links.values()];
}

/** One undo step, with a message. Nothing is deleted: the icons are in the Trash. */
export async function putPageIconsRight(platform: Platform): Promise<void> {
  try {
    const [done] = await platform.db.select('SELECT value FROM meta WHERE key = ?', [META_KEY]);
    if (done) return;
    const { restore, trash } = planIconRepair(await findReplaced(platform));
    if (trash.length > 0) {
      const { libraryBoardId } = useLibraryStore.getState();
      const command = createCompositeCommand(en.downloads.iconsPutRightLabel, [
        createTrashCommand(platform, trash),
        createMarkFailedCommand(platform, restore),
        ...restore.map((id) => createRestoreItemCommand(platform, id, libraryBoardId)),
      ]);
      await useHistoryStore.getState().execute(command);
      if (restore.length > 0)
        useToastStore.getState().show(en.downloads.iconsPutRight(restore.length), {
          onAction: () => void useHistoryStore.getState().undo(),
          duration: 0,
        });
    }
    await platform.db.execute(
      `INSERT INTO meta (key, value) VALUES (?, '1')
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [META_KEY],
    );
  } catch (err) {
    logger.error('Putting page icons right failed', err);
  }
}
