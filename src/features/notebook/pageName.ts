import { hasDrawing } from '@/lib/pages';
import type { Item } from '@/state/types';
import { en } from '@/i18n/en';

const MOST = 60;

/** What a page is called where it is listed: its title, or else how it begins. */
export function pageName(page: Pick<Item, 'title' | 'body' | 'bodyText'>): string {
  if (page.title) return page.title;
  const first = page.bodyText?.split('\n').find((line) => line.trim());
  if (first) return first.trim().slice(0, MOST);
  return hasDrawing(page.body) ? en.notebook.handwritten : en.notebook.untitled;
}

/** Under the name: when it was last changed, and how it goes on. */
export function pageLine(page: Item, now = new Date()): string {
  const at = new Date(page.updatedAt);
  const when =
    at.toDateString() === now.toDateString()
      ? at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      : at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const text = (page.bodyText ?? '').replace(/\s+/g, ' ').trim();
  const more = page.title ? text : text.slice(pageName(page).length).trim();
  return more ? `${when} · ${more.slice(0, MOST)}` : when;
}
