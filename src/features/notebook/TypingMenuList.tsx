import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { FileText } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { Thumb } from '@/design/components';
import { kindLabelOf } from '@/lib/kindMeta';
import { normalize } from '@/lib/normalize';
import { isPage } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import { en } from '@/i18n/en';
import { BLOCKS, type PageActions } from './blocks';
import { findNamed } from './findNamed';
import type { MenuHost, TypingMenu } from './editorSetup';

const HEIGHT = 320;
const WIDTH = 280;

interface Entry {
  id: string;
  label: string;
  icon: React.ReactNode;
  run: () => void;
}

/** The list under the text cursor. `host` hands it the arrow keys and Enter. */
export function TypingMenuList({
  platform,
  editor,
  menu,
  pageId,
  actions,
  host,
}: {
  platform: Platform;
  editor: Editor;
  menu: TypingMenu;
  pageId: string;
  actions: PageActions;
  host: MenuHost;
}) {
  const items = useLibraryStore((s) => s.items);
  const [at, setAt] = useState({ query: '', index: 0 });
  const index = at.query === menu.query ? at.index : 0;

  const entries = useMemo((): Entry[] => {
    const { range, query } = menu;
    if (menu.kind === 'block')
      return BLOCKS.filter((b) => normalize(b.label).includes(normalize(query))).map((b) => ({
        id: b.id,
        label: b.label,
        icon: <b.icon size={18} aria-hidden />,
        run: () => void b.run(editor.chain().focus().deleteRange(range), actions).run(),
      }));
    return findNamed(items.values(), query, pageId).map((item) => ({
      id: item.id,
      label: item.title,
      icon: isPage(item) ? (
        <FileText size={18} aria-hidden />
      ) : (
        <span className="ds-typing-menu__thumb">
          <Thumb platform={platform} item={item} size={128} alt={kindLabelOf(item)} />
        </span>
      ),
      run: () =>
        void editor
          .chain()
          .focus()
          .insertContentAt(range, [
            { type: 'itemLink', attrs: { itemId: item.id, label: item.title } },
            { type: 'text', text: ' ' },
          ])
          .run(),
    }));
  }, [menu, items, editor, pageId, platform, actions]);

  useEffect(() => {
    return host.listen((event) => {
      if (entries.length === 0) return false;
      const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (move) {
        setAt({ query: menu.query, index: (index + move + entries.length) % entries.length });
        return true;
      }
      if (event.key !== 'Enter' && event.key !== 'Tab') return false;
      entries[index]?.run();
      return true;
    });
  }, [entries, index, menu.query, host]);

  if (entries.length === 0) return null;
  const { left, top, bottom } = menu.rect;
  const above = bottom + HEIGHT > window.innerHeight && top > HEIGHT;
  return createPortal(
    <ul
      className="ds-menu ds-typing-menu"
      role="listbox"
      aria-label={menu.kind === 'block' ? en.notebook.addBlock : en.notebook.mentionList}
      style={{
        left: Math.max(8, Math.min(left, window.innerWidth - WIDTH - 8)),
        width: WIDTH,
        maxHeight: HEIGHT,
        ...(above ? { bottom: window.innerHeight - top + 6 } : { top: bottom + 6 }),
      }}
    >
      {entries.map((entry, i) => (
        <li key={entry.id} role="option" aria-selected={i === index}>
          <button
            type="button"
            className="ds-menu__item"
            data-current={i === index || undefined}
            onPointerDown={(e) => e.preventDefault()} // the keyboard stays open
            onClick={entry.run}
          >
            {entry.icon}
            <span className="ds-menu__label">{entry.label}</span>
          </button>
        </li>
      ))}
    </ul>,
    document.body,
  );
}
