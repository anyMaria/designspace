import { useMemo } from 'react';
import { FileText } from 'lucide-react';
import { pagesByNotebook, pagesMentioning, pagesWith } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useSearchStore } from '@/state/searchStore';
import type { Item } from '@/state/types';
import { en } from '@/i18n/en';
import { openItem } from './openItem';
import { pageName } from './pageName';
import './notebook.css';

const MOST = 5;

function Chips({ pages, label }: { pages: Item[]; label: string }) {
  if (pages.length === 0) return null;
  return (
    <section className="ds-page-chips" aria-label={label}>
      <span className="ds-place__muted">{label}</span>
      {pages.slice(0, MOST).map((p) => (
        <button key={p.id} type="button" className="ds-chip" onClick={() => openItem(p.id)}>
          {p.icon ?? <FileText size={14} aria-hidden />}
          {pageName(p)}
        </button>
      ))}
    </section>
  );
}

/** The pages that show or name an item, or another page. */
export function MentionedIn({ id }: { id: string }) {
  const items = useLibraryStore((s) => s.items);
  const notebooks = usePlaygroundStore((s) => s.notebooks);
  const pages = useMemo(() => pagesMentioning(id, items, notebooks), [id, items, notebooks]);
  return <Chips pages={pages} label={en.notebook.mentionedIn} />;
}

/** Pages are on no map, so a search shows the ones it found here. */
export function FoundPages() {
  const text = useSearchStore((s) => s.filter.text ?? '');
  const items = useLibraryStore((s) => s.items);
  const notebooks = usePlaygroundStore((s) => s.notebooks);
  const pages = useMemo(
    () =>
      text.trim() ? pagesWith([...pagesByNotebook(items, notebooks).values()].flat(), text) : [],
    [text, items, notebooks],
  );
  return <Chips pages={pages} label={en.notebook.foundPages(pages.length)} />;
}
