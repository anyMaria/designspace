import { useCallback, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import type { Platform } from '@/platform/types';
import { createCompositeCommand } from '@/commands/composite';
import { useHistoryStore } from '@/commands/history';
import { createTrashCommand } from '@/commands/itemCommands';
import { createSavePageCommand, type PageText } from '@/commands/notebookCommands';
import { itemsOnPage, onlyOnPages } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import type { Item } from '@/state/types';
import { keepDraft } from './openDrafts';

const IDLE_MS = 1200;
const same = (a: PageText, b: PageText): boolean =>
  a.title === b.title && JSON.stringify(a.body) === JSON.stringify(b.body);

/** Saves a page by itself: a moment after the last letter, when the app is put away, and when the
 * page is closed. Everything written in one visit is one undo step. */
export function usePageDraft(platform: Platform, page: Item, editor: Editor | null) {
  const opened = useRef<PageText>({ title: page.title, body: page.body });
  const saved = useRef<PageText>({ title: page.title, body: page.body });
  const title = useRef(page.title);
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);
  /** The document as it was after the last letter: the editor may be gone when the page closes. */
  const doc = useRef(editor?.state.doc);

  const write = useCallback(async (): Promise<void> => {
    window.clearTimeout(timer.current);
    if (!dirty.current || !doc.current) return;
    dirty.current = false;
    const before = saved.current;
    const next: PageText = { title: title.current.trim(), body: doc.current.toJSON() };
    if (same(before, next)) return;
    saved.current = next;
    await createSavePageCommand(platform, page.id, before, next).do();
  }, [platform, page.id]);

  useEffect(() => keepDraft(page.id, write), [page.id, write]);

  const touch = useCallback((): void => {
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void write(), IDLE_MS);
  }, [write]);

  useEffect(() => {
    if (!editor) return;
    doc.current = editor.state.doc;
    const onUpdate = (): void => {
      doc.current = editor.state.doc;
      touch();
    };
    editor.on('update', onUpdate);
    return () => void editor.off('update', onUpdate);
  }, [editor, touch]);

  // Written on another device, or undone, while the page is open here.
  useEffect(() => {
    const now: PageText = { title: page.title, body: page.body };
    if (!editor || dirty.current || same(now, saved.current)) return;
    saved.current = now;
    title.current = page.title;
    const { from, to } = editor.state.selection;
    editor.commands.setContent(page.body as object, { emitUpdate: false });
    const end = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) });
    doc.current = editor.state.doc;
  }, [editor, page.title, page.body]);

  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') void write();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void write().then(() => {
        const before = opened.current;
        const after = saved.current;
        opened.current = after;
        const { items } = useLibraryStore.getState();
        const current = items.get(page.id);
        if (same(before, after) || !current || current.deletedAt) return;
        // Pictures that were taken off the page and are nowhere else.
        const left = itemsOnPage(before.body).filter((id) => !itemsOnPage(after.body).includes(id));
        const unused = onlyOnPages([], items, left);
        const save = createSavePageCommand(platform, page.id, before, after);
        void useHistoryStore
          .getState()
          .execute(
            unused.length > 0
              ? createCompositeCommand(save.label, [save, createTrashCommand(platform, unused)])
              : save,
          );
      });
    };
  }, [platform, page.id, write]);

  const setTitle = useCallback(
    (value: string): void => {
      title.current = value;
      touch();
    },
    [touch],
  );
  return { setTitle, write };
}
