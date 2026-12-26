import { describe, expect, it } from 'vitest';
import { shiftInto } from './keepOnScreen';

describe('keeping a label on the screen', () => {
  it('leaves it where it fits', () => expect(shiftInto(100, 50, 400)).toBe(0));
  it('moves it in from either edge', () => {
    expect(shiftInto(-20, 50, 400)).toBe(28);
    expect(shiftInto(380, 50, 400)).toBe(-38);
  });
  it('shows its start when it is wider than the screen', () => {
    expect(shiftInto(-50, 900, 400)).toBe(58);
  });
});
