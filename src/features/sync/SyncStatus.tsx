import type { Platform } from '@/platform';
import { Button } from '@/design/components';
import { en } from '@/i18n/en';
import { useSettingsStore } from '@/state/settingsStore';
import { getSync } from '@/sync/appSync';
import { useSyncStore } from '@/sync/syncStore';
import { errorText, whenText } from './syncText';

/** One or two lines: is everything the same everywhere, and if not, why. */
export function SyncStatus({ platform }: { platform: Platform }) {
  const { phase, error, lastSyncAt, filesLeft, waiting } = useSyncStore();
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const paused = phase === 'offline' && offlineMode && platform.sync?.role === 'pc';
  return (
    <div className="ds-sync__row">
      <div style={{ flex: 1 }} role="status">
        <div>
          {paused
            ? en.sync.status.offlineMode
            : phase === 'error'
              ? errorText(error)
              : en.sync.status[phase]}
        </div>
        <div className="ds-sync__muted">
          {[
            lastSyncAt ? en.sync.lastSync(whenText(lastSyncAt)) : null,
            filesLeft > 0 ? en.sync.filesLeft(filesLeft) : null,
            waiting > 0 ? en.sync.waiting(waiting) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
      <Button
        variant="secondary"
        disabled={phase === 'syncing'}
        onClick={() => void getSync(platform)?.syncNow()}
      >
        {en.sync.syncNow}
      </Button>
    </div>
  );
}
