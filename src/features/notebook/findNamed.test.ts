import { describe, expect, it } from 'vitest';
import type { Item } from '@/state/types';
import { findNamed } from './findNamed';

const item = (id: string, more: Partial<Item>): Item =>
  ({ id, kind: 'image', title: id, updatedAt: '', ...more }) as Item;

describe('what @ finds', () => {
  it('has the library, pages and mood boards, but not what is only on a page', () => {
    const items = [
      item('red library', {}),
      item('red board', { originBoardId: 'B' }),
      item('red page', { kind: 'note', notebookId: 'N' }),
      item('red on a page', { notebookId: 'N' }),
      item('red gone', { deletedAt: 'x' }),
      item('blue', {}),
    ];
    const found = findNamed(items, 'red', '').map((i) => i.id);
    expect(found).toEqual(['red page', 'red library', 'red board']);
    expect(findNamed(items, 'red', 'red page')).toHaveLength(2);
  });
});
