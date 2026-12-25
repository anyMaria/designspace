import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Maximize2, Trash2 } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Engine } from '@/canvas/Engine';
import type { Item } from '@/state/types';
import { openBlockingOverlay } from '@/app/overlayGate';
import { createSetItemFieldCommand, createTrashCommand } from '@/commands/itemCommands';
import { useHistoryStore } from '@/commands/history';
import { Button, IconButton, ProgressBar, Thumb, Toggle } from '@/design/components';
import { SpaceSwitcher } from '@/features/boards/SpaceSwitcher';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { useLiveSeries } from '@/features/series/useSeries';
import { useDownloadStore } from '@/state/downloadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useQuickAddStore } from '@/state/quickAddStore';
import { en } from '@/i18n/en';
import { collectClipboard, quickAddData, quickAddNote, setQuickAdd } from './addData';
import { useCollect } from './useCollect';
import './quickAdd.css';

const text = en.quickAdd;
const RECENT = 30;

/** One thing that was just added, with room to write down why. */
function RecentItem({ platform, item }: { platform: Platform; item: Item }) {
  const [why, setWhy] = useState(item.why ?? '');
  const download = useDownloadStore((s) => s.downloads.get(item.id));
  const title = item.title || item.bodyText || en.kind[item.kind];
  const execute = useHistoryStore((s) => s.execute);

  function save(): void {
    useQuickAddStore.getState().setEditing(null);
    const next = why.trim() || null;
    if (next !== (item.why ?? null))
      void execute(createSetItemFieldCommand(platform, item.id, 'why', next));
  }

  return (
    <li className="ds-quick__item">
      <span className="ds-quick__thumb">
        <Thumb platform={platform} item={item} size={128} enabled={item.status === 'ok'} />
      </span>
      <div className="ds-quick__text">
        <span className="ds-quick__title">{title}</span>
        {download && (
          <ProgressBar
            value={download.progress ?? undefined}
            label={en.downloads.getting(download.host)}
          />
        )}
        {item.kind !== 'note' && (
          <input
            className="ds-field"
            value={why}
            placeholder={text.why}
            aria-label={text.whyFor(title)}
            onFocus={() => useQuickAddStore.getState().setEditing(item.id)}
            onChange={(e) => setWhy(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={save}
          />
        )}
      </div>
      <IconButton
        icon={<Trash2 size={16} strokeWidth={1.75} />}
        label={text.remove(title)}
        onClick={() => void execute(createTrashCommand(platform, [item.id]))}
      />
    </li>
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
  const { since, collecting, setCollecting, seriesId } = useQuickAddStore();
  const allSeries = useLiveSeries();
  const items = useLibraryStore((s) => s.items);
  const [over, setOver] = useState(false);
  const recent = useMemo(
    () =>
      [...items.values()]
        .filter((i) => !i.deletedAt && i.createdAt >= since)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, RECENT),
    [items, since],
  );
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
        <Button
          variant="ghost"
          aria-label={text.back}
          icon={<Maximize2 size={18} strokeWidth={1.75} />}
          onClick={() => void setQuickAdd(platform, false)}
        />
      </header>
      {allSeries.length > 0 && (
        <label className="ds-quick__bar">
          <span className="ds-quick__hint">{en.series.addingTo}</span>
          <select
            className="ds-field"
            value={seriesId ?? ''}
            onChange={(e) => useQuickAddStore.setState({ seriesId: e.target.value || null })}
          >
            <option value="">{en.series.noSeries}</option>
            {allSeries.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={over ? 'ds-quick__drop ds-quick__drop--over' : 'ds-quick__drop'}>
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
      {recent.length > 0 && <h2 className="ds-quick__heading">{text.recent}</h2>}
      <ul className="ds-quick__list">
        {recent.map((item) => (
          <RecentItem key={item.id} platform={platform} item={item} />
        ))}
      </ul>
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
  useEffect(() => platform.window.onQuickChange?.(useQuickAddStore.getState().setOpen), [platform]);
  return open ? <QuickAddScreen {...props} /> : null;
}
