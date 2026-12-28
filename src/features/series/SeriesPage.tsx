import { useRef, useState, type DragEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ClipboardPaste,
  Merge,
  Paperclip,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Engine } from '@/canvas/Engine';
import type { Item, Series, SeriesPart } from '@/state/types';
import { createCompositeCommand } from '@/commands/composite';
import { createAddToBoardCommand } from '@/commands/boardCommands';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import {
  createAddPartsCommand,
  createJoinPartCommand,
  createLineUpSeriesCommand,
  createMovePartCommand,
  createRemovePartCommand,
} from '@/commands/seriesCommands';
import type { Command } from '@/commands/types';
import { Button, IconButton, Thumb } from '@/design/components';
import { SourceLine } from '@/features/details/SourceLine';
import { readableFiles } from '@/features/import/readableFiles';
import { importFiles } from '@/features/import/importItems';
import { addDropped, collectClipboard } from '@/features/quickAdd/addData';
import { isInLibrary } from '@/lib/boardScope';
import { kindLabelOf } from '@/lib/kindMeta';
import { itemsOfSeries } from '@/lib/series';
import { useBoardStore } from '@/state/boardStore';
import { useFocusStore } from '@/state/focusStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';
import { PartFields, TextField } from './PartFields';
import { SeriesShared } from './SeriesShared';
import { TemplateEditor } from './TemplateEditor';
import { usePasteHere } from './usePasteHere';
import { useSeriesIndex } from './useSeries';

const t = en.series;
const run = (command: Command | null): void => {
  if (command) void useHistoryStore.getState().execute(command);
};

function Part({
  platform,
  series,
  part,
  above,
  n,
  isLast,
  items,
}: {
  platform: Platform;
  series: Series;
  part: SeriesPart;
  above: SeriesPart | undefined;
  n: number;
  isLast: boolean;
  items: Item[];
}) {
  const label = t.partLabel(series.template.partName, n);
  const set = (patch: Partial<SeriesPart>): void =>
    run(createRowsCommand(platform, `Edit ${label}`, changed('series_parts', part.id, patch)));

  return (
    <li className="ds-part" aria-label={label}>
      <div className="ds-part__head">
        {series.template.canBeDone && (
          <button
            type="button"
            className="ds-part__done"
            role="checkbox"
            aria-checked={part.done}
            aria-label={t.done(label)}
            onClick={() => set({ done: !part.done })}
          >
            {part.done && <Check size={16} strokeWidth={3} />}
          </button>
        )}
        <strong className="ds-part__label">{label}</strong>
        <TextField hint value={part.title} label={t.partTitle} onSave={(title) => set({ title })} />
        <div className="ds-part__tools">
          <IconButton
            icon={<ArrowUp size={16} />}
            label={t.moveUp(label)}
            disabled={!above}
            onClick={() => run(createMovePartCommand(platform, part, -1))}
          />
          <IconButton
            icon={<ArrowDown size={16} />}
            label={t.moveDown(label)}
            disabled={isLast}
            onClick={() => run(createMovePartCommand(platform, part, 1))}
          />
          {above && (
            <IconButton
              icon={<Merge size={16} />}
              label={t.join(label)}
              onClick={() => run(createJoinPartCommand(platform, above, part))}
            />
          )}
          <IconButton
            icon={<X size={16} />}
            label={t.removePart(label)}
            onClick={() => run(createRemovePartCommand(platform, part))}
          />
        </div>
      </div>
      <div className="ds-part__body">
        {items.length > 0 && (
          <div className="ds-part__items">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="ds-part__item"
                aria-label={t.openItem(item.title || kindLabelOf(item))}
                onClick={() => useFocusStore.getState().open(item.id)}
              >
                <Thumb
                  platform={platform}
                  item={item}
                  size={512}
                  enabled={item.status === 'ok' && (item.kind !== 'link' || !!item.coverPath)}
                />
              </button>
            ))}
            {items.length === 1 && <span className="ds-place__muted">{items[0].title}</span>}
            <SourceLine caption platform={platform} item={items[0]} />
          </div>
        )}
        <PartFields platform={platform} series={series} part={part} label={label} />
      </div>
    </li>
  );
}

export function SeriesPage({
  platform,
  engine,
  series,
}: {
  platform: Platform;
  engine: Engine | null;
  series: Series;
}) {
  const index = useSeriesIndex();
  const parts = index.parts.get(series.id) ?? [];
  const placements = useLibraryStore((s) => s.placements);
  const board = useBoardStore((s) => s.boards.get(s.currentBoardId ?? ''));
  const [editing, setEditing] = useState(false);
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const middle = () => engine?.viewportCenter() ?? { x: 0, y: 0 };
  usePasteHere((data) => addDropped(platform, data, middle()));

  const items = itemsOfSeries(index, series.id);
  const onBoard = board?.kind === 'board' ? board : null;
  const notHere = items.filter((i) => isInLibrary(i) && !placements.has(i.id));

  async function putOnBoard(): Promise<void> {
    if (!onBoard) return;
    const at = middle();
    await useHistoryStore.getState().execute(
      createCompositeCommand(
        'Put series on board',
        notHere.map((item, i) =>
          createAddToBoardCommand(platform, onBoard.id, item.id, { x: at.x + i * 10, y: at.y }),
        ),
      ),
    );
    run(createLineUpSeriesCommand(platform, series.id));
  }

  function remove(): void {
    run(
      createRowsCommand(
        platform,
        'Remove series',
        changed('series', series.id, { deletedAt: new Date().toISOString() }),
      ),
    );
    usePlaygroundUiStore.getState().openSeries();
    useToastStore.getState().show(t.removed, {
      actionLabel: t.undo,
      onAction: () => void useHistoryStore.getState().undo(),
    });
  }

  function onDrop(e: DragEvent): void {
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    addDropped(platform, e.dataTransfer, middle());
  }

  return (
    <div
      className="ds-place__fill"
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={onDrop}
    >
      <header className="ds-place__bar">
        <IconButton
          icon={<ArrowLeft size={20} />}
          label={t.back}
          onClick={() => usePlaygroundUiStore.getState().openSeries()}
        />
        <input
          key={series.name}
          className="ds-place__name font-display"
          aria-label={t.name}
          defaultValue={series.name}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== series.name)
              run(createRowsCommand(platform, 'Rename', changed('series', series.id, { name })));
          }}
        />
        <IconButton
          icon={<SlidersHorizontal size={20} />}
          label={t.fields}
          active={editing}
          onClick={() => setEditing(!editing)}
        />
        <IconButton
          icon={<X size={20} />}
          label={t.close}
          onClick={() => usePlaygroundUiStore.getState().close()}
        />
      </header>
      <div className="ds-place__scroll">
        <SeriesShared platform={platform} series={series} />
        {editing && <TemplateEditor platform={platform} series={series} onRemove={remove} />}
        <ol className="ds-parts">
          {parts.map((part, i) => (
            <Part
              key={part.id}
              platform={platform}
              series={series}
              part={part}
              above={parts[i - 1]}
              n={i + 1}
              isLast={i === parts.length - 1}
              items={index.items.get(part.id) ?? []}
            />
          ))}
        </ol>
        <div className="ds-series-add">
          <span className="ds-place__muted">{t.addHint}</span>
          <div className="ds-place__row">
            <Button
              variant="primary"
              icon={<Paperclip size={18} />}
              onClick={() => files.current?.click()}
            >
              {t.addFiles}
            </Button>
            <Button
              variant="secondary"
              icon={<ClipboardPaste size={18} />}
              onClick={() => void collectClipboard(platform, middle())}
            >
              {t.paste}
            </Button>
            <Button
              variant="secondary"
              icon={<Plus size={18} />}
              onClick={() => run(createAddPartsCommand(platform, series.id, [[]]))}
            >
              {t.addPart(series.template.partName)}
            </Button>
            {onBoard && notHere.length > 0 && (
              <Button variant="secondary" onClick={() => void putOnBoard()}>
                {t.putHere(onBoard.name)}
              </Button>
            )}
            {onBoard && notHere.length < items.length && (
              <Button
                variant="secondary"
                onClick={() => run(createLineUpSeriesCommand(platform, series.id))}
              >
                {t.lineUp}
              </Button>
            )}
          </div>
          <input
            ref={files}
            type="file"
            hidden
            multiple
            accept="image/*,video/*,.pdf"
            onChange={(e) => {
              void readableFiles([...(e.target.files ?? [])]).then((ready) =>
                importFiles(platform, ready, middle()),
              );
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </div>
  );
}
