import { CircleAlert, Download, Link2, RotateCw, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { Button, IconButton, ProgressBar } from '@/design/components';
import { useDownloadStore } from '@/state/downloadStore';
import { useSettingsStore } from '@/state/settingsStore';
import { useUiStore } from '@/state/uiStore';
import { en } from '@/i18n/en';
import { linkState } from '@/lib/stillLink';
import {
  cancelDownload,
  getAllFiles,
  getFiles,
  keepAsLinks,
  reasonFor,
  wayToFiles,
} from './getFiles';
import './downloads.css';

const t = en.downloads;

/** Looks again when JDownloader is set up or Offline mode is switched. */
function useWays(): void {
  useUiStore((s) => s.jdownloader);
  useSettingsStore((s) => s.offlineMode);
}

/** On a link: the button that turns it into its video or pictures, how far that is, or why it
 * didn't work. The same in Details, in Focus view and in Quick add, on every device. */
export function LinkFiles({ platform, item }: { platform: Platform; item: Item }) {
  useWays();
  const download = useDownloadStore((s) => s.downloads.get(item.id));
  const way = wayToFiles(platform, item);
  if (!way) return null;
  const isAsked = way === 'pc' && item.linkMeta?.files === 'wanted';
  if (download || isAsked)
    return (
      <div className="ds-link-files">
        {isAsked ? (
          <span>{t.pcWill}</span>
        ) : (
          <ProgressBar
            value={download?.progress ?? undefined}
            label={t.getting(download?.host ?? '')}
          />
        )}
        <IconButton
          icon={<X size={14} />}
          label={t.cancel}
          onClick={() => cancelDownload(platform, item.id)}
        />
      </div>
    );
  const problem = item.linkMeta?.files === 'failed' ? item.linkMeta.filesProblem : undefined;
  return (
    <div className="ds-link-files">
      {problem && (
        <span className="ds-link-files__why">
          <CircleAlert size={14} aria-hidden />
          {reasonFor(problem, item.url)}
        </span>
      )}
      {item.linkMeta?.files === 'kept' && <span className="ds-link-files__why">{t.kept}</span>}
      <Button
        icon={problem ? <RotateCw size={14} /> : <Download size={14} />}
        onClick={() => void getFiles(platform, item.id)}
      >
        {!problem
          ? way === 'direct'
            ? t.getFile
            : t.get
          : problem.code === 'large'
            ? t.getAnyway
            : t.tryAgain}
      </Button>
      {linkState(item) === 'link' && (
        <Button
          variant="ghost"
          icon={<Link2 size={14} />}
          onClick={() => void keepAsLinks(platform, [item.id])}
        >
          {t.keep(1)}
        </Button>
      )}
    </div>
  );
}

/** For all the links among these items: convert them, or let them stay links. */
export function AllLinkFiles({ platform, items }: { platform: Platform; items: Item[] }) {
  useWays();
  const downloads = useDownloadStore((s) => s.downloads);
  const links = items.filter(
    (i) =>
      !downloads.has(i.id) &&
      !(platform.kind === 'web' && i.linkMeta?.files === 'wanted') &&
      wayToFiles(platform, i),
  );
  if (links.length === 0) return null;
  const ids = links.map((i) => i.id);
  const open = links.filter((i) => linkState(i) === 'link').map((i) => i.id);
  return (
    <div className="ds-link-files">
      <Button icon={<Download size={14} />} onClick={() => getAllFiles(platform, ids)}>
        {t.getMany(ids.length)}
      </Button>
      {open.length > 0 && (
        <Button
          variant="ghost"
          icon={<Link2 size={14} />}
          onClick={() => void keepAsLinks(platform, open)}
        >
          {t.keep(open.length)}
        </Button>
      )}
    </div>
  );
}
