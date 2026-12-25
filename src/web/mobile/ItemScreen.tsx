import { createAddToLibraryCommand } from '@/commands/boardScopeCommands';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  LayoutGrid,
  Images,
  Link2,
  ListVideo,
  Pencil,
  Play,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { DbRow, Platform } from '@/platform';
import { createPutOnBoardCommand, createTakeOffBoardCommand } from '@/commands/closedBoardCommands';
import {
  createAddConnectionCommand,
  createRemoveConnectionCommand,
} from '@/commands/connectionCommands';
import { useHistoryStore } from '@/commands/history';
import { createSetItemFieldCommand, createTrashCommand } from '@/commands/itemCommands';
import { IconButton, Thumb } from '@/design/components';
import { DetailsPanel } from '@/features/details/DetailsPanel';
import { FontCollectionDetails } from '@/features/details/FontCollectionDetails';
import { ListTile } from '@/features/list/ListTile';
import { en } from '@/i18n/en';
import { kindLabelOf } from '@/lib/kindMeta';
import { useFocusStore } from '@/state/focusStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useManualConnectionsStore } from '@/state/manualConnectionsStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useToastStore } from '@/state/toastStore';
import type { Item } from '@/state/types';
import { BoardSheet } from './BoardSheet';
import { useBoards } from './useBoards';
import { PickItemSheet } from './PickItemSheet';

const t = en.mobile;
const run = (command: Parameters<ReturnType<typeof useHistoryStore.getState>['execute']>[0]) =>
  useHistoryStore.getState().execute(command);

/** One item: its picture, what can be done with it, and everything that is known about it. */
export function ItemScreen({
  platform,
  item,
  onBack,
  onOpen,
  onEditNote,
}: {
  platform: Platform;
  item: Item;
  onBack: () => void;
  onOpen: (id: string) => void;
  onEditNote: (id: string) => void;
}) {
  const [sheet, setSheet] = useState<'connect' | 'boards' | null>(null);
  const [onBoards, setOnBoards] = useState<Set<string>>(new Set());
  const boards = useBoards();
  const isNote = item.kind === 'note';

  useEffect(() => {
    let cancelled = false;
    void platform.db
      .select<DbRow>('SELECT board_id FROM placements WHERE item_id = ?', [item.id])
      .then((rows) => {
        if (!cancelled) setOnBoards(new Set(rows.map((r) => String(r.board_id))));
      });
    return () => {
      cancelled = true;
    };
  }, [platform, item.id]);

  async function toggleBoard(boardId: string): Promise<void> {
    const make = onBoards.has(boardId) ? createTakeOffBoardCommand : createPutOnBoardCommand;
    await run(await make(platform, boardId, item.id));
    setOnBoards((old) => {
      const next = new Set(old);
      if (!next.delete(boardId)) next.add(boardId);
      return next;
    });
  }

  async function addToLibrary(): Promise<void> {
    const libraryId = useLibraryStore.getState().libraryBoardId;
    if (!libraryId) return;
    await run(await createAddToLibraryCommand(platform, libraryId, [item.id]));
    useToastStore.getState().show(en.boards.addedToLibrary(1));
  }

  async function connect(otherId: string): Promise<void> {
    setSheet(null);
    if (useManualConnectionsStore.getState().isConnected(item.id, otherId)) {
      useToastStore.getState().show(en.connections.alreadyConnected);
      return;
    }
    await run(createAddConnectionCommand(platform, item.id, otherId));
  }

  async function trash(): Promise<void> {
    onBack();
    await run(createTrashCommand(platform, [item.id]));
    useToastStore.getState().show(t.trashed, {
      actionLabel: t.undo,
      onAction: () => void useHistoryStore.getState().undo(),
    });
  }

  function openPreview(): void {
    if (isNote) onEditNote(item.id);
    else if (item.kind === 'link' && item.url) void platform.shell.openExternal(item.url);
    else if (item.kind !== 'swatch' && !item.fontCollection) useFocusStore.getState().open(item.id);
  }

  const isPicture = ['image', 'video', 'pdf', 'font'].includes(item.kind) && !item.fontCollection;
  const names = boards.filter((b) => onBoards.has(b.id)).map((b) => b.name);
  return (
    <section className="ds-m-page" aria-label={item.title || kindLabelOf(item)}>
      <header className="ds-m-bar">
        <IconButton icon={<ArrowLeft size={20} />} label={t.back} onClick={onBack} />
        <span className="ds-m-bar__title">{item.title || kindLabelOf(item)}</span>
        <IconButton
          icon={<Star size={20} fill={item.favorite ? 'currentColor' : 'none'} />}
          label={t.favorite}
          active={item.favorite}
          onClick={() =>
            void run(createSetItemFieldCommand(platform, item.id, 'favorite', !item.favorite))
          }
        />
      </header>
      <div className="ds-m-scroll">
        <button
          type="button"
          className="ds-m-preview"
          aria-label={en.focusView.open}
          onClick={openPreview}
          style={
            item.width && item.height
              ? { aspectRatio: `${item.width} / ${item.height}` }
              : undefined
          }
        >
          {isPicture ? (
            <Thumb
              platform={platform}
              item={item}
              size={512}
              fit="contain"
              alt={item.title}
              enabled={item.status === 'ok'}
            />
          ) : (
            <ListTile platform={platform} item={item} thumb={512} />
          )}
          {item.kind === 'video' && (
            <span className="ds-m-preview__play">
              <Play size={28} fill="currentColor" aria-hidden />
            </span>
          )}
        </button>

        <div className="ds-m-actions">
          {isNote && (
            <button type="button" onClick={() => onEditNote(item.id)}>
              <Pencil aria-hidden />
              {t.editNote}
            </button>
          )}
          {item.kind === 'link' && item.url && (
            <button type="button" onClick={openPreview}>
              <ExternalLink aria-hidden />
              {t.openLink}
            </button>
          )}
          <button type="button" onClick={() => setSheet('connect')}>
            <Link2 aria-hidden />
            {t.connect}
          </button>
          {!item.originBoardId && (
            <button type="button" onClick={() => setSheet('boards')}>
              <LayoutGrid aria-hidden />
              {t.addToBoard}
            </button>
          )}
          {item.originBoardId && !isNote && item.kind !== 'swatch' && (
            <button type="button" onClick={() => void addToLibrary()}>
              <Images aria-hidden />
              {en.boards.addToLibrary}
            </button>
          )}
          {!isNote && item.kind !== 'swatch' && !item.partId && (
            <button
              type="button"
              onClick={() => usePlaygroundUiStore.getState().openSeries(null, [item.id])}
            >
              <ListVideo aria-hidden />
              {en.series.addTo}
            </button>
          )}
          <button type="button" onClick={() => void trash()}>
            <Trash2 aria-hidden />
            {t.trash}
          </button>
        </div>
        {names.length > 0 && (
          <p className="ds-m-pad ds-m-muted">
            {t.inBoards}: {names.join(', ')}
          </p>
        )}
        {item.kind === 'link' && item.status === 'pending' && (
          <p className="ds-m-pad ds-m-muted">{t.linkPending}</p>
        )}

        <Connections platform={platform} item={item} onOpen={onOpen} />

        <div className="ds-m-pad">
          {item.fontCollection ? (
            <FontCollectionDetails platform={platform} item={item} />
          ) : (
            !isNote && <DetailsPanel key={item.id} platform={platform} item={item} phone />
          )}
        </div>
      </div>
      {sheet === 'connect' && (
        <PickItemSheet
          platform={platform}
          title={t.connectTitle}
          exclude={item.id}
          onPick={(id) => void connect(id)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'boards' && (
        <BoardSheet
          platform={platform}
          onBoards={onBoards}
          onToggle={(id) => void toggleBoard(id)}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  );
}

/** What this item is connected to, as pictures to tap. */
function Connections({
  platform,
  item,
  onOpen,
}: {
  platform: Platform;
  item: Item;
  onOpen: (id: string) => void;
}) {
  const items = useLibraryStore((s) => s.items);
  const connections = useManualConnectionsStore((s) => s.connections);
  const byItem = useManualConnectionsStore((s) => s.byItem);
  const others = useMemo(
    () =>
      [...(byItem.get(item.id) ?? [])].flatMap((id) => {
        const c = connections.get(id);
        const other = c && items.get(c.fromId === item.id ? c.toId : c.fromId);
        return c && other && !other.deletedAt ? [{ id, label: c.label, other }] : [];
      }),
    [byItem, connections, items, item.id],
  );
  if (others.length === 0) return null;
  return (
    <div className="ds-m-pad">
      <h2 className="ds-m-label">{t.connections}</h2>
      <ul className="ds-m-connections">
        {others.map(({ id, label, other }) => (
          <li key={id}>
            <button
              type="button"
              className="ds-m-tile"
              aria-label={other.title || kindLabelOf(other)}
              onClick={() => onOpen(other.id)}
            >
              <ListTile platform={platform} item={other} thumb={512} />
            </button>
            {label && <span className="ds-m-muted">{label}</span>}
            <button
              type="button"
              className="ds-m-connections__remove"
              aria-label={t.removeConnection}
              onClick={() => void run(createRemoveConnectionCommand(platform, id))}
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
