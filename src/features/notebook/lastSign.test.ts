import { expect, it } from 'vitest';
import { lastSign } from './lastSign';

it('takes one whole emoji, however it is made up', () => {
  expect(lastSign('🎨🧑‍🎨')).toBe('🧑‍🎨');
  expect(lastSign('✏️ ')).toBe('✏️');
  expect(lastSign('ab')).toBe('b');
  expect(lastSign(' ')).toBeNull();
});
