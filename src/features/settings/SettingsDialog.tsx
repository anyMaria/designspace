import { useEffect, useState } from 'react';
import type { Platform, LibraryInfo } from '@/platform';
import type { ItemKind } from '@/state/types';
import { Button, Dialog } from '@/design/components';
import { en } from '@/i18n/en';
import { formatBytes } from '@/lib/formatBytes';
import { logger } from '@/lib/logger';
import { DropInspector } from '@/features/diagnostics/DropInspector';
import { MediaCheck } from '@/features/diagnostics/MediaCheck';
import { buildProblemReport } from '@/features/diagnostics/problemReport';
import { useUiStore } from '@/state/uiStore';
import { useToastStore } from '@/state/toastStore';
import { loadLibraryStats, type LibraryStats } from './libraryStats';
import { LibrarySection } from './LibrarySection';
import { CanvasSection } from './CanvasSection';
import { VocabularySection } from './VocabularySection';
import { ClaudeSection } from '@/features/claude/ClaudeSection';
import { SyncSection } from '@/features/sync/SyncSection';
import { ContentNetworkSection } from './ContentNetworkSection';

type Section =
  'library' | 'canvas' | 'contentNetwork' | 'sync' | 'claude' | 'vocabularies' | 'about';

const SECTIONS: Section[] = [
  'library',
  'canvas',
  'contentNetwork',
  'sync',
  'claude',
  'vocabularies',
  'about',
];

/** The phone or iPad has no library folder, backups or link fetching: that is the PC's work. */
const WEB_SECTIONS: Section[] = ['sync', 'claude', 'canvas', 'vocabularies', 'about'];

export interface SettingsDialogProps {
  platform: Platform;
  library: LibraryInfo;
  onClose: () => void;
}

/** Settings shell (§2.14): Library, Canvas, Content & network, Vocabularies and About. */
export function SettingsDialog({ platform, library, onClose }: SettingsDialogProps) {
  const isWeb = platform.kind === 'web';
  const [section, setSection] = useState<Section>(
    () => useUiStore.getState().settingsPage ?? (isWeb ? 'sync' : 'canvas'),
  );
  const sections = isWeb ? WEB_SECTIONS : SECTIONS;

  return (
    <Dialog title={en.settings.title} onClose={onClose} className="ds-dialog--settings">
      <div style={{ display: 'flex', gap: 'var(--space-5)', minHeight: 0, flex: 1 }}>
        <nav
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            minWidth: 160,
            flex: 'none',
            overflowY: 'auto',
          }}
        >
          {sections
            .filter((id) => !['sync', 'claude'].includes(id) || platform.sync)
            .map((id) => (
              <button
                key={id}
                type="button"
                className="ds-menu__item"
                aria-current={section === id}
                style={
                  section === id
                    ? { background: 'var(--surface-2)', color: 'var(--text-1)' }
                    : undefined
                }
                onClick={() => setSection(id)}
              >
                {en.settings.nav[id]}
              </button>
            ))}
        </nav>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 'var(--space-2)' }}>
          {section === 'about' ? (
            <AboutSection platform={platform} library={library} />
          ) : section === 'library' ? (
            <LibrarySection platform={platform} library={library} />
          ) : section === 'canvas' ? (
            <CanvasSection platform={platform} />
          ) : section === 'sync' ? (
            <SyncSection platform={platform} />
          ) : section === 'claude' ? (
            <ClaudeSection platform={platform} />
          ) : section === 'vocabularies' ? (
            <VocabularySection platform={platform} />
          ) : (
            <ContentNetworkSection platform={platform} />
          )}
        </div>
      </div>
    </Dialog>
  );
}

function AboutSection({ platform, library }: { platform: Platform; library: LibraryInfo }) {
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const isTauri = platform.kind === 'tauri';

  useEffect(() => {
    async function run(): Promise<void> {
      setStats(await loadLibraryStats(platform));
    }
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- platform is stable for the app's lifetime
  }, []);

  async function openLogs(): Promise<void> {
    try {
      await platform.app.openLogs();
    } catch (err) {
      logger.error('Opening the logs folder failed', err);
    }
  }

  async function copyProblemReport(): Promise<void> {
    try {
      await platform.clipboard.writeText(await buildProblemReport(platform));
      useToastStore.getState().show(en.settings.about.problemReportCopied);
    } catch (err) {
      logger.error('Copying the problem report failed', err);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      <Row label={en.settings.about.version} value={__APP_VERSION__} />
      <Row label="Library" value={`${library.name} (${platform.kind})`} />
      {platform.kind !== 'web' && <Row label="Path" value={library.path} />}
      {stats && (
        <>
          <Row
            label={en.settings.about.itemCounts}
            value={en.settings.about.itemCountsSummary(
              stats.totalItems,
              itemCountsBreakdown(stats),
            )}
          />
          <Row label={en.settings.about.diskUsage} value={formatBytes(stats.totalBytes)} />
        </>
      )}
      {isTauri && (
        <Button variant="ghost" onClick={() => void openLogs()} style={{ alignSelf: 'flex-start' }}>
          {en.settings.about.openLogs}
        </Button>
      )}
      <Button
        variant="secondary"
        onClick={() => void copyProblemReport()}
        style={{ alignSelf: 'flex-start' }}
      >
        {en.settings.about.problemReport}
      </Button>
      <p style={{ margin: 0, color: 'var(--text-2)', fontSize: 'var(--text-sm)' }}>
        {en.settings.about.problemReportHelp}
      </p>
      <button
        type="button"
        className="ds-menu__item"
        onClick={() => setShowDiagnostics((v) => !v)}
        style={{ marginTop: 'var(--space-2)' }}
      >
        {en.settings.about.diagnostics}
      </button>
      {showDiagnostics && (
        <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 'var(--space-3)' }}>
          <h3 style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--text-md)' }}>
            {en.settings.diagnostics.dropInspector}
          </h3>
          <DropInspector />
          <div style={{ marginTop: 'var(--space-4)' }}>
            <MediaCheck platform={platform} />
          </div>
        </div>
      )}
    </div>
  );
}

function itemCountsBreakdown(stats: LibraryStats): string {
  return (Object.entries(stats.itemCounts) as [ItemKind, number][])
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([kind, count]) => `${count} ${en.kind[kind].toLowerCase()}${count === 1 ? '' : 's'}`)
    .join(', ');
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-4)' }}>
      <span style={{ color: 'var(--text-2)' }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}
