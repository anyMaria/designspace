import { useEffect, useState } from 'react';
import type { Platform } from '@/platform';
import { Button, Toggle } from '@/design/components';
import { en } from '@/i18n/en';
import { logger } from '@/lib/logger';
import { useToastStore } from '@/state/toastStore';
import { useUiStore } from '@/state/uiStore';
import { getSync } from '@/sync/appSync';
import { useSyncStore } from '@/sync/syncStore';
import { DeviceList } from './DeviceList';
import { StorageMeter } from './StorageMeter';
import { SyncStatus } from './SyncStatus';
import { errorCode, errorText } from './syncText';
import './sync.css';

const SETUP_KEY = 'designspace.sync.setupKey';

function makeSetupKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, 'x');
  localStorage.setItem(SETUP_KEY, key);
  return key;
}

/** Settings → Phone & iPad, in the Windows app. */
export function SyncSection({ platform }: { platform: Platform }) {
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    void platform.sync?.status().then((s) => setAddress(s?.address ?? null));
  }, [platform]);
  if (!platform.sync || address === undefined) return null;
  return address === null ? (
    <Setup platform={platform} onConnected={setAddress} />
  ) : (
    <Connected platform={platform} address={address} onOff={() => setAddress(null)} />
  );
}

export function CopyRow({ platform, value }: { platform: Platform; value: string }) {
  return (
    <div className="ds-sync__row">
      <code className="ds-sync__code">{value}</code>
      <Button
        variant="secondary"
        onClick={() =>
          void platform.clipboard
            .writeText(value)
            .then(() => useToastStore.getState().show(en.sync.copied))
        }
      >
        {en.sync.copy}
      </Button>
    </div>
  );
}

function Setup({
  platform,
  onConnected,
}: {
  platform: Platform;
  onConnected: (address: string) => void;
}) {
  const [key, setKey] = useState(() => localStorage.getItem(SETUP_KEY) ?? makeSetupKey());
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      try {
        await platform.backups.now();
      } catch (err) {
        logger.error('Backup before turning on sync failed', err);
        setError(en.sync.setup.backupFailed);
        return;
      }
      const made = await platform.sync?.connect?.(address, key);
      if (!made) return;
      localStorage.removeItem(SETUP_KEY);
      // Whatever this library was connected to before, it is the one that counts now.
      await platform.db.execute('UPDATE sync_state SET epoch = NULL');
      getSync(platform)?.start();
      onConnected(made.address);
    } catch (err) {
      logger.warn('Connecting to the Worker failed', err);
      setError(errorText(errorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  const t = en.sync.setup;
  return (
    <div className="ds-sync">
      <p>{t.intro}</p>
      <div className="ds-sync__block">
        <h3>{t.step1}</h3>
        <p>{t.step1Text}</p>
        <CopyRow platform={platform} value={key} />
        <Button variant="ghost" onClick={() => setKey(makeSetupKey())}>
          {t.newKey}
        </Button>
      </div>
      <form
        className="ds-sync__block"
        onSubmit={(e) => {
          e.preventDefault();
          void connect();
        }}
      >
        <h3>{t.step2}</h3>
        <label className="ds-sync__field">
          {t.address}
          <input
            className="ds-sync__input"
            value={address}
            placeholder={t.addressPlaceholder}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <p className="ds-sync__muted">{t.backupFirst}</p>
        {error && (
          <p role="alert" className="ds-sync__warning">
            {error}
          </p>
        )}
        <Button variant="primary" type="submit" disabled={busy || address.trim() === ''}>
          {busy ? t.connecting : t.connect}
        </Button>
      </form>
    </div>
  );
}

function Connected({
  platform,
  address,
  onOff,
}: {
  platform: Platform;
  address: string;
  onOff: () => void;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wiping, setWiping] = useState(false);
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt);
  const keepRunning = useUiStore((s) => s.keepRunning);

  async function addDevice(): Promise<void> {
    setError(null);
    try {
      const made = await getSync(platform)?.api.pairCode();
      setCode(made ? `${made.code.slice(0, 4)}-${made.code.slice(4)}` : null);
    } catch (err) {
      setError(errorText(errorCode(err)));
    }
  }

  async function turnOff(empty: boolean): Promise<void> {
    if (!window.confirm(empty ? en.sync.wipeConfirm : en.sync.disconnectConfirm)) return;
    const sync = getSync(platform);
    setError(null);
    sync?.stop();
    try {
      if (empty) {
        setWiping(true);
        while ((await sync?.api.wipe())?.more);
      }
      await platform.sync?.disconnect();
      await platform.db.execute('UPDATE sync_state SET capture = 0, epoch = NULL');
      useSyncStore.setState({ phase: 'off', address: null, storage: null });
      useUiStore.getState().setKeepRunning(false);
      onOff();
    } catch (err) {
      sync?.start();
      setError(errorText(errorCode(err)));
    } finally {
      setWiping(false);
    }
  }

  return (
    <div className="ds-sync">
      <SyncStatus platform={platform} />
      <div className="ds-sync__block">
        <Button variant="primary" onClick={() => void addDevice()}>
          {en.sync.addDevice}
        </Button>
        {code && (
          <>
            <p>{en.sync.pairText(address)}</p>
            <output className="ds-sync__pair-code">{code}</output>
          </>
        )}
        {error && (
          <p role="alert" className="ds-sync__warning">
            {error}
          </p>
        )}
      </div>
      <DeviceList platform={platform} refresh={lastSyncAt} />
      <StorageMeter platform={platform} />
      <div className="ds-sync__row">
        <div style={{ flex: 1 }}>
          <div>{en.sync.keepRunning}</div>
          <div className="ds-sync__muted">{en.sync.keepRunningHelp}</div>
        </div>
        <Toggle
          checked={keepRunning}
          onChange={(on) => useUiStore.getState().setKeepRunning(on)}
          label={en.sync.keepRunning}
        />
      </div>
      <div className="ds-sync__row">
        <Button variant="ghost" onClick={() => void turnOff(false)}>
          {en.sync.disconnect}
        </Button>
        <Button variant="ghost" disabled={wiping} onClick={() => void turnOff(true)}>
          {wiping ? en.sync.wiping : en.sync.wipe}
        </Button>
      </div>
    </div>
  );
}
