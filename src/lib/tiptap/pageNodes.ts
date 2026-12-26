import { Node, mergeAttributes } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import StarterKit from '@tiptap/starter-kit';
import { HashtagDecorations } from './hashtagDecorations';

/** What a notebook page can hold on top of what a note can (docs/PATCH_4_PLAN.md, part 3). These are
 * the shapes only; `features/notebook/pageEditor.ts` adds how they look while writing. */

export type ItemSize = 'small' | 'medium' | 'full';

/** A picture, video, PDF, link… of the library, on its own line. */
export const LibraryItemNode = Node.create({
  name: 'libraryItem',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    itemId: { default: '' },
    size: { default: 'medium' },
    /** It was an @ link before: which text beside it belongs to the same sentence. */
    sentence: { default: null, rendered: false },
  }),
  parseHTML: () => [{ tag: 'div[data-library-item]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-library-item': '' }),
  ],
  renderText: () => '',
});

/** An item or another page, named in a sentence with @. */
export const ItemLinkNode = Node.create({
  name: 'itemLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    itemId: {
      default: '',
      parseHTML: (el) => el.getAttribute('data-item-link'),
      renderHTML: (attrs) => ({ 'data-item-link': String(attrs.itemId) }),
    },
    label: {
      default: '',
      parseHTML: (el) => el.textContent,
      renderHTML: () => ({}),
    },
  }),
  parseHTML: () => [{ tag: 'span[data-item-link]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { class: 'ds-item-link' }),
    String(node.attrs.label),
  ],
  renderText: ({ node }) => String(node.attrs.label),
});

/** How wide a drawing is in its own units, whatever the screen. */
export const DRAWING_WIDTH = 720;

/** Something drawn on the page. */
export const DrawingNode = Node.create({
  name: 'drawing',
  group: 'block',
  atom: true,
  addAttributes: () => ({
    /** Lines like the ones on boards: see `InkStroke`. */
    strokes: { default: [], rendered: false },
    height: { default: 400, rendered: false },
  }),
  parseHTML: () => [{ tag: 'div[data-drawing]' }],
  renderHTML: () => ['div', { 'data-drawing': '' }],
  renderText: () => '',
});

/** Everything on a page except the nodes of our own, which look different while writing. */
export const pageTextExtensions = [
  StarterKit.configure({ link: { openOnClick: false } }),
  HashtagDecorations,
  TaskList,
  TaskItem.configure({ nested: true }),
  Details.configure({ persist: true }),
  DetailsSummary,
  DetailsContent,
];

export const pageExtensions = [...pageTextExtensions, LibraryItemNode, ItemLinkNode, DrawingNode];
