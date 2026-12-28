import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Check, Maximize2, Minimize2, PictureInPicture2 } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Engine } from '@/canvas/Engine';
import type { Item } from '@/state/types';
import { openBlockingOverlay } from '@/app/overlayGate';
import { Button, IconButton, Toggle } from '@/design/components';
import { SpaceSwitcher } from '@/features/boards/SpaceSwitcher';
import { DetailsPanel } from '@/features/details/DetailsPanel';
import { AllLinkFiles } from '@/features/downloads/LinkFiles';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { useLibraryStore } from '@/state/libraryStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { en } from '@/i18n/en';
import {
  collectClipboard,
  onQuickWindow,
  quickAddData,
  quickAddNote,
  setQuickAdd,
  setQuickWide,
} from './addData';
import { groupRecent } from './groupRecent';
import { QuickSeries } from './QuickSeries';
import { RecentItem } from './RecentItem';
import { useCollect } from './useCollect';
import './quickAdd.css';

const text = en.quickAdd;

/** Everything about one item, as in the app's own properties, with the video to look at again. */
function WideDetails({ platform, item }: { platform: Platform; item: Item }) {
  return (
    <>
      {item.kind === 'video' && item.filePath && (
        <video
          key={`${item.id}-player`}
          className="ds-quick__player"
          src={platform.media.originalUrl(item.filePath)}
          poster={platform.cache.url(`t512/${item.id}`, item.thumbV)}
          controls
          playsInline
        />
      )}
      {item.kind === 'note' ? (
        <p>{item.bodyText}</p>
      ) : (
        <DetailsPanel key={item.id} platform={platform} item={item} />
      )}
    </>
  );
}

function QuickNote({ onAdd }: { onAdd: (text: string) => void }) {
  const [draft, setDraft] = useState('');
  return (
    <textarea
      className="ds-field"
      rows={2}
      value={draft}
      placeholder={text.note}
      aria-label={text.note}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (!draft.trim()) return;
        onAdd(draft.trim());
        setDraft('');
      }}
    />
  );
}

function QuickAddScreen({
  platform,
  engine,
  libraryBoardId,
}: {
  platform: Platform;
  engine: Engine | null;
  libraryBoardId: string;
}) {
  const { since, collecting, setCollecting, seriesId, wide } = useQuickAddStore();
  const items = useLibraryStore((s) => s.items);
  const [over, setOver] = useState(false);
  const recent = useMemo(() => groupRecent(items.values(), since), [items, since]);
  /** The row whose fields show: the newest one of a series, until the owner chooses. */
  const [chosen, setChosen] = useState<string | null | undefined>();
  const openKey = chosen === undefined ? (seriesId || wide ? recent.at(0)?.key : null) : chosen;
  const shown = recent.find((r) => r.key === openKey);
  const at = () => engine?.viewportCenter() ?? { x: 0, y: 0 };

  // The map underneath leaves drops, pastes and single keys alone.
  useEffect(() => openBlockingOverlay('quick-add'), []);

  useEffect(() => {
    function onPaste(e: ClipboardEvent): void {
      if (isTypingTarget(e.target) || !e.clipboardData) return;
      // While collecting, the copy itself has already added it.
      if (useQuickAddStore.getState().collecting) return;
      e.preventDefault();
      quickAddData(platform, e.clipboardData, engine?.viewportCenter() ?? { x: 0, y: 0 });
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [platform, engine]);

  useCollect(platform, collecting, () => collectClipboard(platform, at()));

  function onDrop(e: DragEvent): void {
    e.preventDefault();
    setOver(false);
    quickAddData(platform, e.dataTransfer, at());
  }

  return (
    <div
      className="ds-quick"
      data-wide={wide || undefined}
      role="region"
      aria-label={text.title}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={onDrop}
    >
      <header className="ds-quick__bar">
        <span className="ds-quick__hint">{text.addingTo}</span>
        <SpaceSwitcher platform={platform} libraryBoardId={libraryBoardId} placesOnly />
        {!wide && platform.window.nextQuickCorner && (
          <IconButton
            icon={<PictureInPicture2 size={18} strokeWidth={1.75} />}
            label={text.corner}
            onClick={() => void platform.window.nextQuickCorner?.()}
          />
        )}
      </header>
      <div className="ds-quick__main">
        <div className="ds-quick__side">
          <QuickSeries platform={platform} />
          <div
            className={over ? 'ds-quick__drop ds-quick__drop--over' : 'ds-quick__drop'}
            data-less={recent.length > 0 || undefined}
          >
            <strong>{text.drop}</strong>
            <span className="ds-quick__hint">{collecting ? text.collecting : text.paste}</span>
          </div>
          <div className="ds-quick__bar">
            <div>
              <div>{text.collect}</div>
              <div className="ds-quick__hint">{text.collectHelp}</div>
            </div>
            <Toggle checked={collecting} onChange={setCollecting} label={text.collect} />
          </div>
          <QuickNote onAdd={(note) => void quickAddNote(platform, note, at())} />
          {recent.length > 0 && (
            <div className="ds-quick__bar">
              <h2 className="ds-quick__heading">{text.recent}</h2>
              {recent.length > 1 && (
                <AllLinkFiles platform={platform} items={recent.flatMap((r) => r.items)} />
              )}
            </div>
          )}
          <ul className="ds-quick__list">
            {recent.map(({ key, items: its }) => (
              <RecentItem
                key={key}
                platform={platform}
                items={its}
                isOpen={key === openKey}
                beside={wide}
                onToggle={() => setChosen(key === openKey && !wide ? null : key)}
              />
            ))}
          </ul>
        </div>
        {wide && (
          <div className="ds-quick__detail">
            {shown ? (
              <WideDetails key={shown.key} platform={platform} item={shown.items[0]} />
            ) : (
              <p className="ds-quick__hint">{recent.length ? text.chooseOne : text.nothingYet}</p>
            )}
          </div>
        )}
      </div>
      <footer className="ds-quick__foot">
        <Button
          icon={wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          onClick={() => void setQuickWide(platform, !wide)}
        >
          {wide ? text.small : text.addDetails}
        </Button>
        <Button
          variant="primary"
          icon={<Check size={16} />}
          onClick={() => void setQuickAdd(platform, false)}
        >
          {text.finish}
        </Button>
      </footer>
    </div>
  );
}

/** Covers the app while the window is small. The map stays loaded underneath, so going back is
 * instant. */
export function QuickAdd(props: {
  platform: Platform;
  engine: Engine | null;
  libraryBoardId: string;
}) {
  const { platform } = props;
  const open = useQuickAddStore((s) => s.open);
  useEffect(() => platform.window.onQuickChange?.(onQuickWindow), [platform]);
  return open ? <QuickAddScreen {...props} /> : null;
}
