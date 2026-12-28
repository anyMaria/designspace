import { useEffect, useMemo, useState } from 'react';
import type { Platform } from '@/platform';
import { Button, Toggle } from '@/design/components';
import { CopyRow } from '@/features/sync/CopyRow';
import { errorCode, errorText } from '@/features/sync/syncText';
import { en } from '@/i18n/en';
import { useBoardStore } from '@/state/boardStore';
import { setSharedWithClaude } from '@/state/loadSettings';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useSettingsStore } from '@/state/settingsStore';
import { getSync } from '@/sync/appSync';
import { useSyncStore } from '@/sync/syncStore';
import '@/features/sync/sync.css';

const t = en.claude;
/** While a code is showing, how often to look whether Claude has used it. */
const LOOK_EVERY = 3000;

/** Settings → Claude: letting Claude in, and what it can see (docs/CLAUDE_PLAN.md). */
export function ClaudeSection({ platform }: { platform: Platform }) {
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  const connected = useSyncStore((s) => s.claude);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void platform.sync?.status().then((s) => {
      setAddress(s?.address ?? null);
      if (s) return look(platform);
    });
  }, [platform]);
  useEffect(() => {
    if (!code || connected) return;
    const timer = setInterval(() => void look(platform), LOOK_EVERY);
    return () => clearInterval(timer);
  }, [platform, code, connected]);

  async function attempt(work: () => Promise<void>): Promise<void> {
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(errorCode(err)));
    }
  }
  const makeCode = (): Promise<void> =>
    attempt(async () => {
      const made = await getSync(platform)?.api.claudeCode();
      setCode(made ? `${made.code.slice(0, 4)}-${made.code.slice(4)}` : null);
    });
  const disconnect = (): Promise<void> =>
    attempt(async () => {
      if (!window.confirm(t.disconnectConfirm)) return;
      await getSync(platform)?.api.disconnectClaude();
      setCode(null);
      useSyncStore.setState({ claude: false });
    });

  if (address === undefined) return null;
  return (
    <div className="ds-sync">
      <p>{t.intro}</p>
      <p>{t.rules}</p>
      {address === null ? (
        <p className="ds-sync__warning">{t.needsSync}</p>
      ) : connected ? (
        <div className="ds-sync__block">
          <h3>{t.connected}</h3>
          <p>{t.connectedText}</p>
          <Button variant="ghost" onClick={() => void disconnect()}>
            {t.disconnect}
          </Button>
        </div>
      ) : (
        <>
          <div className="ds-sync__block">
            <h3>{t.step1}</h3>
            <p>{t.step1Text}</p>
            <CopyRow platform={platform} value={`${address}/mcp`} />
          </div>
          <div className="ds-sync__block">
            <h3>{t.step2}</h3>
            <p>{t.step2Text}</p>
            <Button variant="primary" onClick={() => void makeCode()}>
              {t.makeCode}
            </Button>
            {code && <output className="ds-sync__pair-code">{code}</output>}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="ds-sync__warning">
          {error}
        </p>
      )}
      {address !== null && <Places platform={platform} />}
    </div>
  );
}

async function look(platform: Platform): Promise<void> {
  try {
    const status = await getSync(platform)?.api.claudeStatus();
    if (!status) return;
    const before = useSyncStore.getState().claude;
    useSyncStore.setState({ claude: status.connected });
    // What is shared already goes to Claude now.
    if (status.connected && !before) void getSync(platform)?.syncNow();
  } catch {
    // No connection: the state stays as it was, and syncing says so.
  }
}

function Places({ platform }: { platform: Platform }) {
  const boards = useBoardStore((s) => s.boards);
  const notebooks = usePlaygroundStore((s) => s.notebooks);
  const shared = useSettingsStore((s) => s.sharedWithClaude);
  const groups = useMemo(
    () =>
      [
        {
          title: t.notebooks,
          list: [...notebooks.values()].filter((n) => !n.deletedAt).sort((a, b) => a.sort - b.sort),
        },
        {
          title: t.boards,
          list: [...boards.values()]
            .filter((b) => b.kind === 'board' && !b.deletedAt)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        },
      ].filter((g) => g.list.length > 0),
    [boards, notebooks],
  );
  return (
    <section className="ds-sync__places" aria-label={t.whatShared}>
      <h3>{t.whatShared}</h3>
      {groups.length === 0 && <p>{t.nothingYet}</p>}
      {groups.map(({ title, list }) => (
        <div key={title} role="group" aria-label={title}>
          <span className="ds-sync__muted">{title}</span>
          {list.map(({ id, name }) => (
            <div key={id} className="ds-sync__row">
              <span className="ds-sync__name">{name}</span>
              <Toggle
                checked={shared.includes(id)}
                onChange={(on) => void setSharedWithClaude(platform, id, on)}
                label={name}
              />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
