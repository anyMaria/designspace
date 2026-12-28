import { expect, it } from 'vitest';
import { coverCss, coverInk } from './coverColor';

it('knows note colours and the owner’s own, and falls back to cream', () => {
  expect(coverCss('#12AB34')).toBe('#12ab34');
  expect(coverCss('unknown')).toBe(coverCss('cream'));
  expect(coverInk('#101010')).toBe('#ffffff');
  expect(coverInk('#fafafa')).not.toBe('#ffffff');
});
