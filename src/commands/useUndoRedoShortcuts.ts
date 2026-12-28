import { useEffect } from 'react';
import { useHistoryStore } from './history';
import { useToastStore } from '@/state/toastStore';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { en } from '@/i18n/en';

function undo(): void {
  const { past, undo: undoLast } = useHistoryStore.getState();
  // A change can still be on its way, and then there is something to take back after all.
  void undoLast().then(() => {
    const now = useHistoryStore.getState();
    if (past.length === 0 && now.past.length === 0 && now.future.length === 0)
      useToastStore.getState().show(en.toasts.nothingToUndo);
  });
}

/** Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y — §2.15. In a field they are for the text, but only while there
 * is typing to take back: right after adding a word the cursor is still in its field, and Ctrl+Z
 * is meant for the word. */
export function installUndoRedo(): () => void {
  let typedIn: EventTarget | null = null;
  const onInput = (e: Event): void => {
    typedIn = e.target;
  };
  const forget = (): void => {
    typedIn = null;
  };
  const unsubscribe = useHistoryStore.subscribe(forget);

  function onKeyDown(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    const { target } = e;
    if (isTypingTarget(target)) {
      const field = target as HTMLElement;
      // A page or a note keeps its own steps, also from before the last save.
      if (field.isContentEditable || typedIn === field) return;
      field.blur();
    }
    e.preventDefault();
    if (key === 'y' || e.shiftKey) void useHistoryStore.getState().redo();
    else undo();
  }

  window.addEventListener('input', onInput, true);
  window.addEventListener('focusin', forget);
  window.addEventListener('keydown', onKeyDown);
  return () => {
    unsubscribe();
    window.removeEventListener('input', onInput, true);
    window.removeEventListener('focusin', forget);
    window.removeEventListener('keydown', onKeyDown);
  };
}

export function useUndoRedoShortcuts(): void {
  useEffect(() => installUndoRedo(), []);
}
