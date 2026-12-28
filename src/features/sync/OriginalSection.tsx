import { useEffect, useState } from 'react';
import type { Platform } from '@/platform';
import { Button, Toggle } from '@/design/components';
import { en } from '@/i18n/en';
import { useToastStore } from '@/state/toastStore';
import type { Item } from '@/state/types';
import { getSync } from '@/sync/appSync';
import { isKept, keepOnDevice } from '@/web/deviceFiles';
import { errorCode, errorText } from './syncText';

const t = en.sync.original;
const LOOK_AGAIN = 5_000;
/** Small enough to hand to the Share sheet (which can save to Photos); more is a download. */
const SHARE_UP_TO = 150 * 1024 * 1024;

type Asked = 'no' | 'asking' | 'waiting' | 'ready' | 'failed';

/** In the web app: where an item's original is, "Get original" and "Keep on this device". */
export function OriginalSection({ platform, item }: { platform: Platform; item: Item }) {
  const { fileHash: hash } = item;
  const [here, setHere] = useState(false);
  const [kept, setKept] = useState(false);
  const [asked, setAsked] = useState<Asked>('no');
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    if (!hash) return;
    let cancelled = false;
    void platform.db
      .select("SELECT 1 FROM cloud_files WHERE hash = ? AND original <> 'safe'", [hash])
      .then((rows) => !cancelled && setHere(rows.length > 0));
    void isKept(platform, hash).then((on) => !cancelled && setKept(on));
    return () => {
      cancelled = true;
    };
  }, [platform, hash]);

  const ask = async (again: boolean): Promise<void> => {
    if (!hash) return;
    try {
      const answer = await getSync(platform)?.api.requestOriginal(hash, again);
      if (answer) setAsked(answer.state);
    } catch (err) {
      setAsked('no');
      useToastStore.getState().show(errorText(errorCode(err)));
    }
  };

  // The PC answers within half a minute when it is on.
  useEffect(() => {
    if (asked !== 'waiting') return;
    const timer = setInterval(() => void ask(false), LOOK_AGAIN);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ask` only changes with the item
  }, [asked, hash]);

  // The Share sheet has to open within the tap, so the file is fetched before it.
  const size = item.fileSize ?? Infinity;
  useEffect(() => {
    if (asked !== 'ready' || size > SHARE_UP_TO || !('share' in navigator)) return;
    let cancelled = false;
    void (async () => {
      const response = await fetch(`/api/originals/${hash}`);
      if (!response.ok || cancelled) return;
      const type = item.mime ?? '';
      const made = new File([await response.blob()], item.fileName ?? 'original', { type });
      if (!cancelled && navigator.canShare({ files: [made] })) setFile(made);
    })().catch(() => undefined); // the download link stays
    return () => {
      cancelled = true;
    };
  }, [asked, hash, size, item.mime, item.fileName]);

  async function toggleKept(on: boolean): Promise<void> {
    if (!hash) return;
    setKept(on);
    try {
      await keepOnDevice(platform, hash, on);
    } catch {
      setKept(!on);
      useToastStore.getState().show(en.sync.errors.offline);
    }
  }

  if (!hash) return null;
  return (
    <div className="ds-sync__block" data-testid="original-section">
      <span className="ds-sync__muted">{here ? t.onDevice : t.online}</span>
      {!here && (
        <div className="ds-sync__row">
          <span style={{ flex: 1 }}>{kept ? t.kept : t.keep}</span>
          <Toggle checked={kept} onChange={(on) => void toggleKept(on)} label={t.keep} />
        </div>
      )}
      {!here && (asked === 'no' || asked === 'asking') && (
        <Button
          variant="secondary"
          disabled={asked === 'asking'}
          onClick={() => {
            setAsked('asking');
            void ask(true);
          }}
        >
          {asked === 'asking' ? t.asking : t.get}
        </Button>
      )}
      {asked === 'waiting' && <p role="status">{t.waiting}</p>}
      {asked === 'failed' && <p role="alert">{t.failed}</p>}
      {asked === 'ready' &&
        (file ? (
          <Button
            variant="primary"
            onClick={() => void navigator.share({ files: [file] }).catch(() => undefined)}
          >
            {t.ready}
          </Button>
        ) : (
          <a
            className="ds-button ds-button--primary"
            href={`/api/originals/${hash}`}
            download={item.fileName ?? 'original'}
          >
            {t.ready}
          </a>
        ))}
    </div>
  );
}
