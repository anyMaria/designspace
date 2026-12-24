import { useCallback, useEffect, useState } from 'react';
import { getPlatform, type Platform } from '@/platform';
import { installEscapeListener } from '@/app/escapeStack';
import { Shell } from '@/app/Shell';
import { Button } from '@/design/components';
import { errorCode, errorText } from '@/features/sync/syncText';
import { en } from '@/i18n/en';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { logger } from '@/lib/logger';
import { useReducedMotionSync } from '@/lib/useReducedMotionSync';
import { useLibraryStore } from '@/state/libraryStore';
import { loadMachineSettings, startMachineSettingsPersistence } from '@/state/loadMachineSettings';
import { getSync, startSync } from '@/sync/appSync';
import { reloadStores } from '@/sync/refresh';
import { useSyncStore } from '@/sync/syncStore';
import { resumePendingFontIngest } from '@/workers/fontIngestQueue';
import { resumePendingIngest } from '@/workers/ingestQueue';
import { resumePendingPdfIngest } from '@/workers/pdfIngestQueue';
import { resumePendingVideoIngest } from '@/workers/videoIngestQueue';
import { isTablet, openDevice, type DeviceState } from './device';
import { fetchPreviews, pruneMedia } from './deviceFiles';
import { MobileShell } from './mobile/MobileShell';
import { PairScreen } from './PairScreen';
import { startServiceWorker } from './serviceWorker';
import './web.css';

type Screen =
  | { at: 'starting' | 'other_tab' | 'no_storage' }
  | { at: 'pair' | 'loading' | 'ready'; platform: Platform }
  | { at: 'failed'; platform: Platform; error: string };

/** What was interrupted while something added here was being prepared. */
async function resumeIngest(platform: Platform): Promise<void> {
  try {
    await Promise.all([
      resumePendingIngest(platform),
      resumePendingVideoIngest(platform),
      resumePendingPdfIngest(platform),
      resumePendingFontIngest(platform),
    ]);
  } catch (err) {
    logger.error('Resuming ingest failed', err);
  }
}

let opening: Promise<{ platform: Platform; state: DeviceState }> | null = null;
/** Once per page: the library's lock is held from here on. */
function open(): Promise<{ platform: Platform; state: DeviceState }> {
  opening ??= (async () => {
    const platform = await getPlatform();
    const state = await openDevice(platform);
    if (state !== 'no_storage' && state !== 'other_tab') {
      await startServiceWorker();
      await loadMachineSettings(platform);
      startMachineSettingsPersistence(platform);
    }
    return { platform, state };
  })();
  return opening;
}

/** The library is on this device: show it and keep it in step from now on. */
async function begin(platform: Platform): Promise<void> {
  await reloadStores(platform);
  await startSync(platform);
  void resumeIngest(platform);
  void pruneMedia(platform);
}

export function WebApp() {
  const [screen, setScreen] = useState<Screen>({ at: 'starting' });
  useReducedMotionSync();
  useEffect(() => installEscapeListener(window, isTypingTarget), []);

  /** The first time: everything the PC has shared so far. */
  const load = useCallback(async (platform: Platform): Promise<void> => {
    setScreen({ at: 'loading', platform });
    try {
      await getSync(platform)?.replaceLibrary();
      await begin(platform);
      setScreen({ at: 'ready', platform });
    } catch (err) {
      logger.error('Getting the library failed', err);
      const code = errorCode(err);
      setScreen(
        code === 'not_paired'
          ? { at: 'pair', platform }
          : { at: 'failed', platform, error: errorText(code) },
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function start(): Promise<void> {
      try {
        const { platform, state } = await open();
        if (cancelled) return;
        if (state === 'other_tab' || state === 'no_storage') setScreen({ at: state });
        else if (state === 'new') setScreen({ at: 'pair', platform });
        else if (state === 'paired') await load(platform);
        else {
          await begin(platform);
          setScreen({ at: 'ready', platform });
        }
      } catch (err) {
        logger.error('Failed to start Designspace', err);
        setScreen({ at: 'no_storage' });
      }
    }
    void start();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const t = en.sync.pair;
  switch (screen.at) {
    case 'starting':
      return <div className="ds-web-center" aria-busy="true" />;
    case 'other_tab':
    case 'no_storage':
      return (
        <div className="ds-web-center">
          <p>{screen.at === 'other_tab' ? t.otherTab : t.noStorage}</p>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            {t.retry}
          </Button>
        </div>
      );
    case 'pair':
      return <PairScreen platform={screen.platform} onPaired={() => void load(screen.platform)} />;
    case 'loading':
      return (
        <div className="ds-web-center" aria-busy="true">
          <div className="ds-web-spinner" />
          <p role="status">{t.loading}</p>
        </div>
      );
    case 'failed':
      return (
        <div className="ds-web-center">
          <p>{t.failed}</p>
          <p role="alert" className="ds-web-error">
            {screen.error}
          </p>
          <Button variant="primary" onClick={() => void load(screen.platform)}>
            {t.retry}
          </Button>
        </div>
      );
    case 'ready':
      return <Library platform={screen.platform} />;
  }
}

function Library({ platform }: { platform: Platform }) {
  const [tablet] = useState(isTablet);
  const phase = useSyncStore((s) => s.phase);
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt);
  const libraryBoardId = useLibraryStore((s) => s.libraryBoardId);
  const library = platform.library.current();

  // After every round of syncing, the previews that came with it.
  useEffect(() => {
    if (lastSyncAt !== null)
      fetchPreviews(platform).catch((err: unknown) => logger.warn('Fetching previews failed', err));
  }, [platform, lastSyncAt]);

  if (phase === 'signed_out')
    return (
      <PairScreen
        platform={platform}
        signedOut
        onPaired={() => {
          useSyncStore.setState({ phase: 'syncing', error: null });
          void getSync(platform)?.syncNow();
        }}
      />
    );
  if (!libraryBoardId || !library) return null;
  return tablet ? (
    <Shell
      platform={platform}
      library={library}
      libraryBoardId={libraryBoardId}
      benchCount={null}
    />
  ) : (
    <MobileShell platform={platform} libraryBoardId={libraryBoardId} />
  );
}
