import { useEffect, useState } from 'react';
import { LayoutTemplate, Map as MapIcon, Plus } from 'lucide-react';
import type { Platform } from '@/platform';
import { createCreateBoardCommand } from '@/commands/boardCommands';
import { useHistoryStore } from '@/commands/history';
import { Button, Thumb } from '@/design/components';
import { loadBoardSummaries, type BoardSummary } from '@/features/boards/boardSummaries';
import { en } from '@/i18n/en';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { NameSheet } from './NameSheet';
import { useBoards } from './useBoards';

const t = en.mobile;

/** The Library map and every board, with a few of their pictures. */
export function BoardsScreen({
  platform,
  libraryBoardId,
  onOpen,
}: {
  platform: Platform;
  libraryBoardId: string;
  onOpen: (boardId: string) => void;
}) {
  const boards = useBoards();
  const items = useLibraryStore((s) => s.items);
  const [summaries, setSummaries] = useState<Map<string, BoardSummary>>(new Map());
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadBoardSummaries(platform).then((all) => {
      if (!cancelled) setSummaries(all);
    });
    return () => {
      cancelled = true;
    };
  }, [platform, items, boards.length]);

  async function create(name: string): Promise<void> {
    setNaming(false);
    const { command, board } = createCreateBoardCommand(platform, name);
    await useHistoryStore.getState().execute(command);
    onOpen(board.id);
  }

  const card = (id: string, name: string, isMap: boolean) => {
    const summary = summaries.get(id);
    return (
      <button key={id} type="button" className="ds-m-board" onClick={() => onOpen(id)}>
        <span className="ds-m-board__cover">
          {(summary?.coverIds ?? []).map((itemId) => {
            const item = items.get(itemId);
            return item ? (
              <Thumb key={itemId} platform={platform} item={item} size={512} />
            ) : (
              <span key={itemId} />
            );
          })}
          {!summary?.coverIds.length && <MapIcon size={24} aria-hidden />}
        </span>
        <span className="ds-m-board__name">{name}</span>
        <span className="ds-m-muted">{t.items(summary?.count ?? 0)}</span>
        {isMap && <span className="ds-m-board__badge">{t.map}</span>}
      </button>
    );
  };

  return (
    <section className="ds-m-screen" aria-label={t.boards}>
      <header className="ds-m-head">
        <h1 className="font-display">{t.boards}</h1>
        <Button
          variant="secondary"
          icon={<LayoutTemplate size={16} />}
          onClick={() => usePlaygroundUiStore.getState().openSeries()}
        >
          {en.series.open}
        </Button>
        <Button variant="secondary" icon={<Plus size={16} />} onClick={() => setNaming(true)}>
          {t.newBoard}
        </Button>
      </header>
      <div className="ds-m-scroll">
        <div className="ds-m-boards">
          {card(libraryBoardId, t.library, true)}
          {boards.map((b) => card(b.id, b.name, false))}
        </div>
      </div>
      {naming && (
        <NameSheet
          title={t.newBoard}
          label={t.newBoardName}
          onSave={(name) => void create(name)}
          onClose={() => setNaming(false)}
        />
      )}
    </section>
  );
}
