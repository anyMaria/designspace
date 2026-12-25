import { useState } from 'react';
import type { Platform } from '@/platform';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { errorCode, errorText } from '@/features/sync/syncText';
import { getSync } from '@/sync/appSync';
import { gateOf } from '@/sync/gate';
import { deviceName, isTablet, shouldInstallFirst } from './device';

const t = en.sync.pair;

/** Joins the library with the code that the PC shows. Also after this device was signed out. */
export function PairScreen({
  platform,
  signedOut = false,
  onPaired,
}: {
  platform: Platform;
  signedOut?: boolean;
  onPaired: () => void;
}) {
  const [install, setInstall] = useState(() => !signedOut && shouldInstallFirst());
  const [code, setCode] = useState('');
  const [name, setName] = useState(deviceName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pair(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const kind = isTablet() ? 'tablet' : 'phone';
      const made = await getSync(platform)?.api.pair(code, name.trim() || deviceName(), kind);
      if (!made) return;
      await gateOf(platform).quiet.execute('UPDATE sync_state SET device_num = ?', [made.num]);
      // Asks the browser not to clear the library when space runs low.
      await navigator.storage.persist().catch(() => false);
      onPaired();
    } catch (err) {
      setError(errorText(errorCode(err)));
    } finally {
      setBusy(false);
    }
  }

  if (install)
    return (
      <div className="ds-web-center">
        <h1 className="font-display">{t.title}</h1>
        <p>{t.install}</p>
        <Button variant="ghost" onClick={() => setInstall(false)}>
          {t.continueAnyway}
        </Button>
      </div>
    );

  return (
    <form
      className="ds-web-center"
      onSubmit={(e) => {
        e.preventDefault();
        void pair();
      }}
    >
      <h1 className="font-display">{t.title}</h1>
      <p>{signedOut ? t.signedOut : t.text}</p>
      <label className="ds-web-field">
        {t.code}
        <input
          className="ds-web-input ds-web-input--code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABCD-2345"
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          spellCheck={false}
          maxLength={12}
        />
      </label>
      <label className="ds-web-field">
        {t.name}
        <input
          className="ds-web-input"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="ds-web-error">
          {error}
        </p>
      )}
      <Button variant="primary" type="submit" disabled={busy || code.trim().length < 8}>
        {t.connect}
      </Button>
    </form>
  );
}
