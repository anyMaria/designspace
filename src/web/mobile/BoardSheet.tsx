import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { Platform } from '@/platform';
import { createCreateBoardCommand } from '@/commands/boardCommands';
import { useHistoryStore } from '@/commands/history';
import { en } from '@/i18n/en';
import { useBoards } from './useBoards';
import { NameSheet } from './NameSheet';
import { Sheet } from './Sheet';

const t = en.mobile;

/** Which boards an item is on, with a tap to put it there or take it off. */
export function BoardSheet({
  platform,
  onBoards,
  onToggle,
  onClose,
}: {
  platform: Platform;
  onBoards: Set<string>;
  onToggle: (boardId: string) => void;
  onClose: () => void;
}) {
  const boards = useBoards();
  const [naming, setNaming] = useState(false);

  async function create(name: string): Promise<void> {
    setNaming(false);
    const { command, board } = createCreateBoardCommand(platform, name);
    await useHistoryStore.getState().execute(command);
    onToggle(board.id);
  }

  if (naming)
    return (
      <NameSheet
        title={t.newBoard}
        label={t.newBoardName}
        onSave={(name) => void create(name)}
        onClose={() => setNaming(false)}
      />
    );
  return (
    <Sheet title={t.addToBoard} onClose={onClose}>
      <div className="ds-m-list">
        {boards.map((b) => (
          <button
            key={b.id}
            type="button"
            role="checkbox"
            aria-checked={onBoards.has(b.id)}
            onClick={() => onToggle(b.id)}
          >
            <span>{b.name}</span>
            {onBoards.has(b.id) && <Check size={18} aria-hidden />}
          </button>
        ))}
        <button type="button" onClick={() => setNaming(true)}>
          <span>{t.newBoard}</span>
          <Plus size={18} aria-hidden />
        </button>
      </div>
    </Sheet>
  );
}
