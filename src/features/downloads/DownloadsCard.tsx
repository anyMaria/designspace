import { Button, Panel, ProgressBar } from '@/design/components';
import { useDownloadStore } from '@/state/downloadStore';
import { en } from '@/i18n/en';
import { cancelDownloads } from './getFiles';

/** "Getting the files from instagram.com · Cancel", bottom-right while links are being swapped for
 * their files. */
export function DownloadsCard() {
  const downloads = useDownloadStore((s) => s.downloads);
  const all = [...downloads.values()];
  if (all.length === 0) return null;
  const label =
    all.length === 1 ? en.downloads.getting(all[0].host) : en.downloads.gettingMany(all.length);
  const known = all.every((d) => d.progress !== null);
  const sum = all.reduce((total, d) => total + (d.progress ?? 0), 0);
  return (
    <Panel className="ds-progress-card">
      <span style={{ textAlign: 'center' }}>{label}</span>
      <ProgressBar value={known ? sum / all.length : undefined} label={label} />
      <Button variant="ghost" onClick={cancelDownloads}>
        {en.importProgress.cancel}
      </Button>
    </Panel>
  );
}
