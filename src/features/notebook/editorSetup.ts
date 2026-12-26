import { Extension, type Editor, type Range } from '@tiptap/core';
import { Placeholder } from '@tiptap/extensions';
import { PluginKey } from '@tiptap/pm/state';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { Suggestion } from '@tiptap/suggestion';
import type { Platform } from '@/platform/types';
import {
  DrawingNode,
  ItemLinkNode,
  LibraryItemNode,
  pageTextExtensions,
} from '@/lib/tiptap/pageNodes';
import { en } from '@/i18n/en';
import { DrawingView } from './DrawingView';
import { ItemLinkView } from './ItemLinkView';
import { LibraryItemView } from './LibraryItemView';

/** The list that opens while typing: `/` for blocks, `@` for items and pages. */
export interface TypingMenu {
  kind: 'block' | 'item';
  query: string;
  range: Range;
  /** Where the text cursor is on the screen. */
  rect: { left: number; top: number; bottom: number };
}

/** Returns true when the open list used the key. */
type KeyListener = (event: KeyboardEvent) => boolean;

/** Between the editor, which knows when a list should open, and the list. */
export interface MenuHost {
  show: (menu: TypingMenu | null) => void;
  onKey: KeyListener;
  /** The open list takes the arrow keys and Enter; returns how to stop. */
  listen: (listener: KeyListener) => () => void;
}

export function createMenuHost(show: MenuHost['show']): MenuHost {
  let listener: KeyListener | null = null;
  return {
    show,
    onKey: (event) => listener?.(event) ?? false,
    listen: (next) => {
      listener = next;
      return () => {
        if (listener === next) listener = null;
      };
    },
  };
}

function typingMenus(host: MenuHost) {
  const suggestion = (editor: Editor, char: string, kind: TypingMenu['kind']) =>
    Suggestion({
      editor,
      char,
      pluginKey: new PluginKey(`page-${kind}`),
      allowSpaces: kind === 'item',
      items: () => [],
      render: () => {
        const show = (props: {
          query: string;
          range: Range;
          clientRect?: (() => DOMRect | null) | null;
        }): void => {
          const rect = props.clientRect?.();
          if (rect)
            host.show({
              kind,
              query: props.query,
              range: props.range,
              rect: { left: rect.left, top: rect.top, bottom: rect.bottom },
            });
        };
        return {
          onStart: show,
          onUpdate: show,
          onKeyDown: ({ event }) => host.onKey(event),
          onExit: () => host.show(null),
        };
      },
    });
  return Extension.create({
    name: 'typingMenus',
    addProseMirrorPlugins() {
      return [suggestion(this.editor, '/', 'block'), suggestion(this.editor, '@', 'item')];
    },
  });
}

export function editorExtensions(platform: Platform, host: MenuHost) {
  return [
    ...pageTextExtensions,
    LibraryItemNode.extend({
      addOptions: () => ({ platform }),
      addNodeView: () => ReactNodeViewRenderer(LibraryItemView),
    }),
    ItemLinkNode.extend({
      addNodeView: () =>
        ReactNodeViewRenderer(ItemLinkView, {
          stopEvent: ({ event }) => !!(event.target as Element).closest?.('button'),
        }),
    }),
    DrawingNode.extend({
      addNodeView: () => ReactNodeViewRenderer(DrawingView, { stopEvent: () => true }),
    }),
    Placeholder.configure({
      includeChildren: true,
      placeholder: ({ node }) =>
        node.type.name === 'heading'
          ? en.notebook.headingHint
          : node.type.name === 'detailsSummary'
            ? en.notebook.toggleHint
            : en.notebook.writeHint,
    }),
    typingMenus(host),
  ];
}

export function insertItems(editor: Editor, ids: string[], range?: Range): void {
  const at = range ?? { from: editor.state.selection.to, to: editor.state.selection.to };
  editor
    .chain()
    .focus()
    .insertContentAt(at, [
      ...ids.map((itemId) => ({ type: 'libraryItem', attrs: { itemId } })),
      { type: 'paragraph' },
    ])
    .run();
}
