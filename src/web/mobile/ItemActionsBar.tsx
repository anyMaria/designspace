import { ExternalLink, Link2, MinusCircle } from 'lucide-react';
import type { Platform } from '@/platform';
import type { Engine } from '@/canvas/Engine';
import { createRemoveFromBoardCommand } from '@/commands/boardCommands';
import { useHistoryStore } from '@/commands/history';
import { en } from '@/i18n/en';
import { kindLabelOf } from '@/lib/kindMeta';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useToastStore } from '@/state/toastStore';

/** What can be done with the item that is chosen on the map. */
export function ItemActionsBar({
  platform,
  engine,
  itemId,
  onOpen,
}: {
  platform: Platform;
  engine: Engine | null;
  itemId: string;
  onOpen: (id: string) => void;
}) {
  const item = useLibraryStore((s) => s.items.get(itemId));
  const board = useBoardStore((s) => s.boards.get(s.currentBoardId ?? ''));
  if (!item) return null;
  return (
    <div className="ds-m-mapbar">
      <span className="ds-m-bar__title">{item.title || kindLabelOf(item)}</span>
      <button type="button" onClick={() => onOpen(itemId)} aria-label={en.mobile.open}>
        <ExternalLink size={20} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={en.mobile.connect}
        onClick={() => {
          engine?.startConnectPick(itemId);
          useToastStore.getState().show(en.mobile.tapToConnect);
        }}
      >
        <Link2 size={20} aria-hidden />
      </button>
      {board?.kind === 'board' && item.originBoardId !== board.id && (
        <button
          type="button"
          aria-label={en.boards.removeFromBoard}
          onClick={() =>
            void useHistoryStore
              .getState()
              .execute(createRemoveFromBoardCommand(platform, board.id, [itemId]))
          }
        >
          <MinusCircle size={20} aria-hidden />
        </button>
      )}
    </div>
  );
}
