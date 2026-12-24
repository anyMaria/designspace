import { useState } from 'react';
import type { Platform } from '@/platform';
import { Button, ProgressBar } from '@/design/components';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';
import { logger } from '@/lib/logger';
import { getSync } from '@/sync/appSync';
import { storageLevel, useSyncStore } from '@/sync/syncStore';
import { errorCode, errorText } from './syncText';

const gb = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`;

interface BigFile {
  key: string;
  hash: string;
  size: number;
  title: string | null;
}

/** How full the free space on Cloudflare is, with a warning well before it runs out and a way to
 * make room. */
export function StorageMeter({ platform }: { platform: Platform }) {
  const storage = useSyncStore((s) => s.storage);
  const level = useSyncStore((s) => storageLevel(s.storage, s.storageFull));
  const [files, setFiles] = useState<BigFile[] | null>(null);
  if (!storage) return null;

  async function load(): Promise<void> {
    try {
      const details = await getSync(platform)?.api.storage();
      const largest = details?.largest ?? [];
      const rows = await platform.db.select<{ file_hash: string; title: string }>(
        `SELECT file_hash, title FROM items WHERE file_hash IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(largest.map((f) => f.key.slice(2)))],
      );
      const titles = new Map(rows.map((r) => [r.file_hash, r.title]));
      setFiles(
        largest.map((f) => {
          const hash = f.key.slice(2);
          return { key: f.key, hash, size: f.size, title: titles.get(hash) ?? null };
        }),
      );
    } catch (err) {
      useToastStore.getState().show(errorText(errorCode(err)));
    }
  }

  /** The PC removes it with its next round, because no item wants it online any more. */
  async function takeOff(file: BigFile): Promise<void> {
    try {
      await platform.db.execute('UPDATE items SET cloud_skip = 1 WHERE file_hash = ?', [file.hash]);
      if (platform.sync?.role === 'pc') await getSync(platform)?.api.deleteFiles([file.key]);
      setFiles((all) => all?.filter((f) => f.key !== file.key) ?? null);
      useToastStore.getState().show(en.sync.removedOnline);
      void getSync(platform)?.syncNow();
    } catch (err) {
      logger.warn('Taking a file off Cloudflare failed', err);
      useToastStore.getState().show(errorText(errorCode(err)));
    }
  }

  return (
    <div className="ds-sync__block">
      <h3>{en.sync.storage}</h3>
      <ProgressBar value={storage.used / storage.free} label={en.sync.storage} />
      <p>{en.sync.storageUsed(gb(storage.used), gb(storage.free))}</p>
      {level > 0 && (
        <p role="status" className="ds-sync__warning">
          {en.sync.storageWarn[level]}
        </p>
      )}
      <p>{en.sync.storageHelp}</p>
      <Button
        variant="ghost"
        onClick={() => (files ? setFiles(null) : void load())}
        aria-expanded={files !== null}
      >
        {files ? en.sync.hideBiggest : en.sync.biggest}
      </Button>
      {files?.map((file) => (
        <div key={file.key} className="ds-sync__row">
          <span className="ds-sync__name">{file.title ?? en.sync.unknownFile}</span>
          <span className="ds-sync__muted">{gb(file.size)}</span>
          {file.key.startsWith('l/') ? (
            <Button variant="ghost" onClick={() => void takeOff(file)}>
              {en.sync.removeOnline}
            </Button>
          ) : (
            <span className="ds-sync__muted">{en.sync.waitingForPc}</span>
          )}
        </div>
      ))}
    </div>
  );
}
