import { useEffect, useRef, type CSSProperties } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Platform } from '@/platform';
import { useHistoryStore } from '@/commands/history';
import { createSetItemFieldCommand, createTrashCommand } from '@/commands/itemCommands';
import { createSaveNoteBodyCommand } from '@/commands/noteCommands';
import { useEscape } from '@/app/useEscape';
import { Button } from '@/design/components';
import { noteColorNames, noteColors, noteStyles, type NoteColor } from '@/design/tokens';
import { en } from '@/i18n/en';
import { emptyNoteBody, noteExtensions } from '@/lib/noteText';
import type { Item } from '@/state/types';

const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Writing a note on a phone: the whole screen is the paper. */
export function NoteScreen({
  platform,
  item,
  onClose,
}: {
  platform: Platform;
  item: Item;
  onClose: () => void;
}) {
  const editor = useEditor({
    extensions: noteExtensions,
    content: (item.body as object | null) ?? emptyNoteBody(),
    autofocus: 'end',
  });
  const saved = useRef(JSON.stringify(item.body ?? null));

  function save(): void {
    if (!editor || editor.isDestroyed) return;
    const body = editor.getJSON();
    const text = JSON.stringify(body);
    if (text === saved.current) return;
    saved.current = text;
    void useHistoryStore
      .getState()
      .execute(createSaveNoteBodyCommand(platform, item.id, body, editor.getText()));
  }

  // The app can be closed by a swipe at any moment.
  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') save();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `save` reads the editor when called
  }, [editor]);

  function done(): void {
    save();
    onClose();
    // Nothing was written: don't leave an empty card behind.
    if (editor?.isEmpty)
      void useHistoryStore.getState().execute(createTrashCommand(platform, [item.id]));
  }
  useEscape(true, done, { allowWhileTyping: true });

  const name = (item.color as NoteColor | null) ?? 'cream';
  const style = noteStyles[name] ?? noteStyles.cream;
  return (
    <section
      className="ds-m-note"
      aria-label={en.mobile.addNote}
      style={
        {
          '--paper': css(noteColors[name] ?? noteColors.cream),
          '--note-text': css(style.text),
          '--note-hash': css(style.hashtag),
        } as CSSProperties
      }
    >
      <header className="ds-m-bar">
        <div className="ds-m-note__colors" role="group" aria-label={en.mobile.noteColor}>
          {noteColorNames.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={en.notes.colorLabel(color)}
              aria-pressed={color === name}
              style={{ background: css(noteColors[color]) }}
              onClick={() =>
                void useHistoryStore
                  .getState()
                  .execute(createSetItemFieldCommand(platform, item.id, 'color', color))
              }
            />
          ))}
        </div>
        <Button variant="primary" onClick={done}>
          {en.mobile.done}
        </Button>
      </header>
      <EditorContent editor={editor} className="ds-m-note__paper" />
    </section>
  );
}
