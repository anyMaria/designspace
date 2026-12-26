import { useEffect, useState } from 'react';
import type { Platform } from '@/platform';
import { Button, Tabs } from '@/design/components';
import { en } from '@/i18n/en';
import { formatBytes } from '@/lib/formatBytes';
import { logger } from '@/lib/logger';
import { getSync } from '@/sync/appSync';
import { useSyncStore } from '@/sync/syncStore';
import { deviceUsage } from '@/web/deviceFiles';
import { CopyRow } from './CopyRow';
import { DeviceList } from './DeviceList';
import { StorageMeter } from './StorageMeter';
import { SyncStatus } from './SyncStatus';
import { errorCode, errorText } from './syncText';
import './sync.css';

/** The same page as on the PC, seen from a phone or tablet. */
export function DeviceSection({ platform }: { platform: Platform }) {
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt);
  const [usage, setUsage] = useState<{ used: number; safe: boolean } | null>(null);
  useEffect(() => {
    void deviceUsage().then(setUsage);
  }, [lastSyncAt]);

  async function signOut(): Promise<void> {
    const [unsent] = await platform.db.select<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM sync_fields WHERE dirty = 1)
            + (SELECT COUNT(*) FROM cloud_files WHERE original <> 'safe') AS n`,
    );
    if (!window.confirm(unsent.n > 0 ? en.sync.signOutUnsent : en.sync.signOutThisConfirm)) return;
    const sync = getSync(platform);
    sync?.stop();
    try {
      const list = await sync?.api.devices();
      if (list) await sync?.api.removeDevice(list.me);
    } catch (err) {
      // No connection: it can still be signed out from the PC.
      logger.warn('Telling the Worker about signing out failed', err);
    }
    await platform.sync?.disconnect();
    window.location.reload();
  }

  return (
    <div className="ds-sync">
      <SyncStatus platform={platform} />
      <StorageMeter platform={platform} />
      <div className="ds-sync__block">
        <h3>{en.mobile.onThisDevice}</h3>
        {usage && <p>{en.mobile.usedHere(formatBytes(usage.used))}</p>}
        {usage && !usage.safe && <p className="ds-sync__muted">{en.mobile.notSafe}</p>}
      </div>
      <Shortcut platform={platform} />
      <DeviceList platform={platform} refresh={lastSyncAt} />
      <div className="ds-sync__block">
        <Button variant="ghost" onClick={() => void signOut()}>
          {en.sync.signOutThis}
        </Button>
        <span className="ds-sync__muted">
          {en.mobile.version} {__APP_VERSION__}
        </span>
      </div>
    </div>
  );
}

/** How to make "Send to Designspace" for the Share menu of an iPhone or iPad. */
function Shortcut({ platform }: { platform: Platform }) {
  const t = en.sync.shortcut;
  const [key, setKey] = useState<string | null>(null);
  // The buttons of the Shortcuts app are in the language of the device.
  const [language, setLanguage] = useState<'en' | 'fr'>(() =>
    navigator.language.startsWith('fr') ? 'fr' : 'en',
  );
  const [error, setError] = useState<string | null>(null);

  async function make(): Promise<void> {
    setError(null);
    try {
      setKey((await getSync(platform)?.api.shortcutKey())?.token ?? null);
    } catch (err) {
      setError(errorText(errorCode(err)));
    }
  }

  return (
    <div className="ds-sync__block">
      <h3>{t.title}</h3>
      <p>{t.text}</p>
      {!key && (
        <Button variant="secondary" onClick={() => void make()}>
          {t.make}
        </Button>
      )}
      {error && (
        <p role="alert" className="ds-sync__warning">
          {error}
        </p>
      )}
      {key && (
        <>
          <span className="ds-sync__muted">{t.address}</span>
          <CopyRow platform={platform} value={`${location.origin}/api/send/${key}?`} />
          <span className="ds-sync__muted">{t.keyOnce}</span>
          <Tabs
            aria-label={t.language}
            tabs={(['en', 'fr'] as const).map((id) => ({ id, label: t.languages[id] }))}
            value={language}
            onChange={setLanguage}
          />
          <ol className="ds-sync__steps" lang={language}>
            {t.steps[language].map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="ds-sync__muted" lang={language}>
            {t.more[language]}
          </p>
        </>
      )}
    </div>
  );
}
