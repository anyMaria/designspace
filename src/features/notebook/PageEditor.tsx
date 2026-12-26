import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Bold, Italic, PenLine, Redo2, SmilePlus, Undo2 } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { useEscape } from '@/app/useEscape';
import { useHistoryStore } from '@/commands/history';
import { createSetItemFieldCommand } from '@/commands/itemCommands';
import { IconButton } from '@/design/components';
import { InkTools } from '@/features/ink/InkControls';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { emptyNoteBody } from '@/lib/noteText';
import { useInkUiStore } from '@/state/inkUiStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import type { Item } from '@/state/types';
import { en } from '@/i18n/en';
import { addFilesToPage } from './addToPage';
import { BLOCKS, type PageActions } from './blocks';
import { LibraryPicker } from './LibraryPicker';
import { openItem } from './openItem';
import { EmojiPicker } from './EmojiPicker';
import { createMenuHost, editorExtensions, insertItems, type TypingMenu } from './editorSetup';
import { MentionedIn } from './PageChips';
import { attachPageInk } from './pageInk';
import { TypingMenuList } from './TypingMenuList';
import { usePageDraft } from './usePageDraft';

const t = en.notebook;

/** At once: `commands.focus` waits for a frame, and the first letters would be lost. */
function typeAtEnd(editor: Editor): void {
  editor.commands.setTextSelection(editor.state.doc.content.size);
  editor.view.focus();
}

/** Above the title: the page's icon, or how to give it one. */
function PageIcon({ platform, page }: { platform: Platform; page: Item }) {
  const [open, setOpen] = useState(false);
  useEscape(open, () => setOpen(false), { allowWhileTyping: true });
  const label = page.icon ? t.changeIcon : t.addIcon;
  return (
    <div className="ds-page__icon">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        data-icon={page.icon ? '' : undefined}
        onClick={() => setOpen(!open)}
      >
        {page.icon ?? (
          <>
            <SmilePlus size={16} aria-hidden />
            {label}
          </>
        )}
      </button>
      {open && (
        <>
          <span className="ds-popup__away" onPointerDown={() => setOpen(false)} />
          <div className="ds-popup__menu">
            <EmojiPicker
              value={page.icon ?? null}
              onChange={(icon) => {
                setOpen(false);
                void useHistoryStore
                  .getState()
                  .execute(createSetItemFieldCommand(platform, page.id, 'icon', icon));
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** One page: its title, the buttons, and the writing. */
export function PageEditor({
  platform,
  page,
  head,
  tools,
}: {
  platform: Platform;
  page: Item;
  /** Left and right of the buttons: going back, and what can be done with the page. */
  head: ReactNode;
  tools: ReactNode;
}) {
  const [menu, setMenu] = useState<TypingMenu | null>(null);
  const [picking, setPicking] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const notebookId = page.notebookId ?? '';

  // The editor is made once for a page; what it calls must not depend on a later render.
  const [host] = useState(() => createMenuHost(setMenu));
  const [extensions] = useState(() => editorExtensions(platform, host));

  const editor = useEditor({
    extensions,
    content: (page.body as object | null) ?? emptyNoteBody(),
    editorProps: {
      attributes: { 'aria-label': t.pageText },
      handlePaste: (_view, event) => takeFiles(event.clipboardData),
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        return takeFiles(event.dataTransfer, at);
      },
      handleClick: (_view, _pos, event) => {
        const target = event.target as HTMLElement;
        const id = target.closest('[data-item-link]')?.getAttribute('data-item-link');
        const href = target.closest('a[href]')?.getAttribute('href');
        if (id) openItem(id);
        else if (href && /^https?:/.test(href)) void platform.shell.openExternal(href);
        return !!id || !!href;
      },
    },
  });
  const { setTitle, write } = usePageDraft(platform, page, editor);

  async function put(list: File[], at?: number): Promise<void> {
    const ids = await addFilesToPage(platform, list, notebookId);
    if (ids.length === 0 || editor.isDestroyed) return;
    insertItems(editor, ids, at === undefined ? undefined : { from: at, to: at });
    await write();
  }
  function takeFiles(data: DataTransfer | null, at?: number): boolean {
    const list = [...(data?.files ?? [])];
    if (list.length > 0) void put(list, at);
    return list.length > 0;
  }

  // Items that were sent here with "Add to a page" go to its end.
  useEffect(() => {
    const { choosingFor } = usePlaygroundUiStore.getState();
    if (choosingFor.length === 0) return;
    usePlaygroundUiStore.setState({ choosingFor: [] });
    const end = editor.state.doc.content.size;
    insertItems(editor, choosingFor, { from: end, to: end });
  }, [editor]);

  // Writing by hand goes anywhere on the page.
  const { pageTool, hasPen } = useInkUiStore();
  const { setPageTool } = useInkUiStore.getState();
  useEffect(
    () =>
      scroll.current && ink.current
        ? attachPageInk(scroll.current, ink.current, editor)
        : undefined,
    [editor],
  );
  useEscape(pageTool !== null, () => setPageTool(null));

  // Typing starts at the end of the page when no other place was chosen.
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const ink = useInkUiStore.getState();
      // While writing by hand the text has no focus, so what was written is undone from here.
      if (ink.pageTool && (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey || e.key.toLowerCase() === 'y') editor.commands.redo();
        else editor.commands.undo();
        return;
      }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || e.target !== document.body) return;
      ink.setPageTool(null);
      typeAtEnd(editor);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor]);

  /** The buttons for text: with them, writing by hand is over. */
  const typing = () => {
    setPageTool(null);
    return editor.chain().focus();
  };
  const actions: PageActions = {
    writeByHand: () => setPageTool(useInkUiStore.getState().lastTool),
    chooseFiles: () => files.current?.click(),
    chooseFromLibrary: () => setPicking(true),
  };
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      undo: e.can().undo(),
      redo: e.can().redo(),
      blocks: BLOCKS.filter((b) => b.active && e.isActive(...b.active)).map((b) => b.id),
    }),
  });

  return (
    <div className="ds-page" data-writing={pageTool ? (hasPen ? 'pen' : 'all') : undefined}>
      <div className="ds-place__bar ds-page__bar">
        {head}
        <div
          className="ds-page__tools"
          role="toolbar"
          aria-label={t.toolbar}
          onPointerDown={(e) => e.preventDefault()} // writing goes on where it was
          onMouseDown={(e) => e.preventDefault()}
        >
          <IconButton
            icon={<PenLine size={18} />}
            label={t.writeByHand}
            active={pageTool !== null}
            onClick={() => (pageTool ? setPageTool(null) : actions.writeByHand())}
          />
          <IconButton
            icon={<Undo2 size={18} />}
            label={en.series.undo}
            disabled={!state.undo}
            onClick={() =>
              pageTool ? editor.commands.undo() : editor.chain().focus().undo().run()
            }
          />
          <IconButton
            icon={<Redo2 size={18} />}
            label={t.redo}
            disabled={!state.redo}
            onClick={() =>
              pageTool ? editor.commands.redo() : editor.chain().focus().redo().run()
            }
          />
          <IconButton
            icon={<Bold size={18} />}
            label={t.bold}
            active={state.bold}
            onClick={() => typing().toggleBold().run()}
          />
          <IconButton
            icon={<Italic size={18} />}
            label={t.italic}
            active={state.italic}
            onClick={() => typing().toggleItalic().run()}
          />
          {BLOCKS.filter((b) => b.onBar).map((b) => (
            <IconButton
              key={b.id}
              icon={<b.icon size={18} />}
              label={b.label}
              active={state.blocks.includes(b.id)}
              onClick={() => b.run(typing(), actions).run()}
            />
          ))}
        </div>
        {tools}
      </div>
      <div
        ref={scroll}
        className="ds-place__scroll ds-page__scroll"
        onClick={(e) => !pageTool && e.target === e.currentTarget && typeAtEnd(editor)}
      >
        <PageIcon platform={platform} page={page} />
        <input
          key={page.title}
          className="ds-page__title font-display"
          aria-label={t.pageTitle}
          placeholder={t.untitled}
          defaultValue={page.title}
          readOnly={pageTool !== null}
          autoFocus={!page.title && !page.bodyText}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void write()}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            // At once: `commands.focus` waits for a frame, and the first letters would be lost.
            editor.commands.setTextSelection(0);
            editor.view.focus();
          }}
        />
        <EditorContent editor={editor} className="ds-page__text" />
        <MentionedIn id={page.id} />
      </div>
      <canvas ref={ink} className="ds-page__ink" aria-hidden />
      {pageTool && (
        <div className="ds-page__write">
          <InkTools
            platform={platform}
            tools={['pen', 'highlighter', 'eraser']}
            tool={pageTool}
            onTool={(tool) => tool !== 'lasso' && setPageTool(tool)}
            onUndo={() => editor.commands.undo()}
            onDone={() => setPageTool(null)}
          />
        </div>
      )}
      <input
        ref={files}
        type="file"
        hidden
        multiple
        accept="image/*,video/*,.pdf"
        onChange={(e) => {
          void put([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {menu && (
        <TypingMenuList
          platform={platform}
          editor={editor}
          menu={menu}
          pageId={page.id}
          actions={actions}
          host={host}
        />
      )}
      {picking && (
        <LibraryPicker
          platform={platform}
          onClose={() => setPicking(false)}
          onPick={(ids) => {
            setPicking(false);
            insertItems(editor, ids);
          }}
        />
      )}
    </div>
  );
}
