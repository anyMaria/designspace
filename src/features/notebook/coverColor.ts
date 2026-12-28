import { noteColors, noteTextColor, type NoteColor } from '@/design/tokens';

/** The colour of a notebook: one of the note colours, or one of the owner's own (`#rrggbb`). */
export function coverNumber(color: string): number {
  if (/^#[0-9a-f]{6}$/i.test(color)) return Number.parseInt(color.slice(1), 16);
  return noteColors[color as NoteColor] ?? noteColors.cream;
}

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

export const coverCss = (color: string): string => css(coverNumber(color));

/** What can be read on it. */
export function coverInk(color: string): string {
  const n = coverNumber(color);
  const light = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return css(light > 0.55 ? noteTextColor : 0xffffff);
}
