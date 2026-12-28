import { useBoardStore } from '@/state/boardStore';
import type { Board } from '@/state/types';

/** The one that was changed last comes first. */
export function useBoards(): Board[] {
  const boards = useBoardStore((s) => s.boards);
  return [...boards.values()]
    .filter((b) => b.kind === 'board' && !b.deletedAt)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
