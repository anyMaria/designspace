import { useCallback, useEffect, useState } from 'react';
import type { Platform } from '@/platform';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { useToastStore } from '@/state/toastStore';
import { getSync } from '@/sync/appSync';
import type { DeviceInfo } from '@/sync/api';
import { errorCode, errorText, whenText } from './syncText';

/** Everything that can reach the library, with a way out for each. */
export function DeviceList({ platform, refresh }: { platform: Platform; refresh: unknown }) {
  const [list, setList] = useState<{ me: string; devices: DeviceInfo[] } | null>(null);
  const isPc = platform.sync?.role === 'pc';

  const load = useCallback(async (): Promise<void> => {
    try {
      setList((await getSync(platform)?.api.devices()) ?? null);
    } catch {
      setList(null); // the status line says why
    }
  }, [platform]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the request answers
    void load();
  }, [load, refresh]);

  async function signOut(id: string): Promise<void> {
    try {
      await getSync(platform)?.api.removeDevice(id);
      await load();
    } catch (err) {
      useToastStore.getState().show(errorText(errorCode(err)));
    }
  }

  if (!list) return null;
  return (
    <div className="ds-sync__block">
      <h3>{en.sync.devices}</h3>
      {list.devices.map((d) => (
        <div key={d.id} className="ds-sync__row">
          <span className="ds-sync__name">{d.name}</span>
          <span className="ds-sync__muted">
            {d.id === list.me ? en.sync.thisDevice : en.sync.lastSeen(whenText(d.last_seen_at))}
          </span>
          {d.id !== list.me && (isPc || d.kind === 'shortcut') && (
            <Button variant="ghost" onClick={() => void signOut(d.id)}>
              {en.sync.signOut}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
