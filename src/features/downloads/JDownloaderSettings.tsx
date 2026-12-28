import { useEffect, useState, type SyntheticEvent } from 'react';
import type { JdAccount, JDownloaderBackend, Platform } from '@/platform/types';
import { Button } from '@/design/components';
import { logger } from '@/lib/logger';
import { useDownloadStore } from '@/state/downloadStore';
import type { ConvertLinks } from '@/lib/linkKinds';
import { useLibraryStore } from '@/state/libraryStore';
import { setConvertLinks } from '@/state/loadSettings';
import { useSettingsStore } from '@/state/settingsStore';
import { useUiStore } from '@/state/uiStore';
import { en } from '@/i18n/en';
import { getAllFiles, stillLinks } from './getFiles';

const text = en.downloads;

function problem(err: unknown): string {
  const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : null;
  logger.warn('MyJDownloader', code);
  return code === 'jd_sign_in' ? text.wrongLogin : text.signInFailed;
}

/** Settings → Content & network: the owner's MyJDownloader account. */
export function JDownloaderSettings({
  platform,
  jd,
}: {
  platform: Platform;
  jd: JDownloaderBackend;
}) {
  const items = useLibraryStore((s) => s.items);
  const convertLinks = useSettingsStore((s) => s.convertLinks);
  useDownloadStore((s) => s.downloads); // counts again when one starts or ends
  const [account, setAccount] = useState<JdAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function show(next: JdAccount | null): void {
    setAccount(next);
    useUiStore.getState().setJdownloader(next !== null);
  }

  useEffect(() => {
    void jd.account().then(show);
  }, [jd]);

  async function run(work: () => Promise<JdAccount | null>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      show(await work());
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy(false);
    }
  }

  function signIn(e: SyntheticEvent<HTMLFormElement>): void {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (name: string): string => {
      const value = data.get(name);
      return typeof value === 'string' ? value : '';
    };
    void run(() => jd.signIn(field('email'), field('password')));
  }

  const left = account ? stillLinks(platform, items.values()) : [];
  return (
    <section className="ds-jd">
      <div>
        <div>{text.account}</div>
        <p>{text.accountHelp}</p>
      </div>
      {account ? (
        <>
          <div>{text.signedInAs(account.email)}</div>
          {account.device ? (
            <label className="ds-jd__row">
              {text.device}
              <select
                className="ds-field"
                value={account.device.id}
                disabled={busy}
                onChange={(e) => {
                  const id = e.target.value;
                  void run(() => jd.refresh(id));
                }}
              >
                {account.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p role="alert">{text.noDevice}</p>
          )}
          {left.length > 0 && (
            <div className="ds-jd__row">
              {text.stillLinks(left.length)}
              <Button onClick={() => getAllFiles(platform, left)}>
                {text.getMany(left.length)}
              </Button>
            </div>
          )}
          <label className="ds-jd__row">
            {text.byItself}
            <select
              className="ds-field"
              value={convertLinks}
              onChange={(e) => void setConvertLinks(platform, e.target.value as ConvertLinks)}
            >
              {(['posts', 'all', 'ask'] as const).map((which) => (
                <option key={which} value={which}>
                  {text.byItselfOptions[which]}
                </option>
              ))}
            </select>
          </label>
          <p>{text.byItselfHint}</p>
          <p>{text.needs}</p>
          <p>{text.clipboardTip}</p>
          <div className="ds-jd__row">
            <Button disabled={busy} onClick={() => void run(() => jd.refresh())}>
              {text.checkAgain}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => jd.signOut().then(() => null))}
            >
              {text.signOut}
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={signIn}>
          <p>{text.needs}</p>
          <input
            className="ds-field"
            name="email"
            type="email"
            required
            autoComplete="off"
            placeholder={text.email}
            aria-label={text.email}
          />
          <input
            className="ds-field"
            name="password"
            type="password"
            required
            autoComplete="off"
            placeholder={text.password}
            aria-label={text.password}
          />
          <p>{text.passwordNote}</p>
          <Button variant="primary" type="submit" disabled={busy}>
            {busy ? text.signingIn : text.signIn}
          </Button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
