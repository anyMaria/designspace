import { useState } from 'react';
import { ChevronDown, ChevronUp, RotateCw, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { Button, IconButton, Panel, ProgressBar } from '@/design/components';
import { useDownloadStore } from '@/state/downloadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useUiStore } from '@/state/uiStore';
import { en } from '@/i18n/en';
import { cancelDownload, getAllFiles, getFiles, keepAsLinks, reasonFor } from './getFiles';
import './downloads.css';

const t = en.downloads;
/** These are about the account, not about the link. */
const ACCOUNT = new Set(['jd_sign_in', 'jd_offline']);

/** Bottom-right while links are being swapped for their files: how far each one is, why one didn't
 * work, and links that could be tried too. */
export function DownloadsCard({ platform }: { platform: Platform }) {
  const { downloads, failed, offered, putAway } = useDownloadStore();
  const items = useLibraryStore((s) => s.items);
  const [open, setOpen] = useState(false);
  const isLink = (id: string): boolean => {
    const item = items.get(id);
    return item?.kind === 'link' && !item.deletedAt;
  };
  const running = [...downloads];
  const problems = [...failed].filter(([id]) => isLink(id));
  const more = offered.filter(isLink);
  if (running.length + problems.length + more.length === 0) return null;

  const known = running.every(([, d]) => d.progress !== null);
  const sum = running.reduce((total, [, d]) => total + (d.progress ?? 0), 0);
  const label =
    running.length === 1 ? t.getting(running[0][1].host) : t.gettingMany(running.length);
  const needsAccount = problems.some(([, p]) => ACCOUNT.has(p.code));
  const nameOf = (id: string): string => items.get(id)?.title || (items.get(id)?.url ?? '');

  return (
    <Panel className="ds-progress-card ds-downloads" role="region" aria-label={t.title}>
      <div className="ds-downloads__head">
        <span>
          {running.length > 0 ? label : problems.length > 0 ? t.didNotWork(problems.length) : null}
          {running.length === 0 && problems.length === 0 && t.couldTry(more.length)}
        </span>
        {running.length + problems.length > 0 && (
          <IconButton
            icon={open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            label={open ? t.hideEach : t.showEach}
            onClick={() => setOpen(!open)}
          />
        )}
        {running.length === 0 && (
          <IconButton icon={<X size={16} />} label={t.close} onClick={putAway} />
        )}
      </div>
      {running.length > 0 && !open && (
        <ProgressBar value={known ? sum / running.length : undefined} label={label} />
      )}
      {open && (
        <ul>
          {running.map(([id, d]) => (
            <li key={id} className="ds-downloads__row">
              <div className="ds-downloads__text">
                <span className="ds-downloads__title">{nameOf(id)}</span>
                <ProgressBar value={d.progress ?? undefined} label={t.getting(d.host)} />
              </div>
              <IconButton
                icon={<X size={14} />}
                label={t.cancelOne(nameOf(id))}
                onClick={() => cancelDownload(platform, id)}
              />
            </li>
          ))}
          {problems.map(([id, problem]) => (
            <li key={id} className="ds-downloads__row">
              <div className="ds-downloads__text">
                <span className="ds-downloads__title">{nameOf(id)}</span>
                <span className="ds-downloads__why">{reasonFor(problem, items.get(id)?.url)}</span>
              </div>
              <IconButton
                icon={<RotateCw size={14} />}
                label={t.tryOneAgain(nameOf(id))}
                onClick={() => void getFiles(platform, id)}
              />
            </li>
          ))}
        </ul>
      )}
      {running.length > 0 && problems.length > 0 && <span>{t.didNotWork(problems.length)}</span>}
      {running.length + problems.length > 0 && more.length > 0 && (
        <span>{t.couldTry(more.length)}</span>
      )}
      <div className="ds-downloads__buttons">
        {needsAccount && (
          <Button
            variant="primary"
            onClick={() => useUiStore.getState().openSettingsAt('contentNetwork')}
          >
            {t.openSettings}
          </Button>
        )}
        {problems.length > 0 && (
          <Button
            onClick={() =>
              getAllFiles(
                platform,
                problems.map(([id]) => id),
              )
            }
          >
            {problems.length > 1 ? t.tryAllAgain : t.tryAgain}
          </Button>
        )}
        {more.length > 0 && (
          <Button onClick={() => getAllFiles(platform, more)}>{t.tryThese(more.length)}</Button>
        )}
        {problems.length + more.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => void keepAsLinks(platform, [...problems.map(([id]) => id), ...more])}
          >
            {t.keep(problems.length + more.length)}
          </Button>
        )}
        {running.length > 1 && (
          <Button
            variant="ghost"
            onClick={() => running.forEach(([id]) => cancelDownload(platform, id))}
          >
            {t.cancelAll}
          </Button>
        )}
        {running.length === 1 && !open && (
          <Button variant="ghost" onClick={() => cancelDownload(platform, running[0][0])}>
            {t.cancel}
          </Button>
        )}
      </div>
    </Panel>
  );
}
