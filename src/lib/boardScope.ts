import type { Item, Placement } from '@/state/types';

/** What was added while a board was open belongs to that board alone (`originBoardId`): it stays
 * out of the Library map, its list, its search and the Inbox. */
export function isInLibrary(item: Pick<Item, 'originBoardId'>): boolean {
  return !item.originBoardId;
}

/** Whether an item counts in the space that is open, whose `placements` these are: the library's
 * items everywhere, and what is only on this board. */
export function belongsHere(
  item: Pick<Item, 'id' | 'originBoardId'>,
  placements: ReadonlyMap<string, Placement>,
): boolean {
  return isInLibrary(item) || placements.has(item.id);
}
