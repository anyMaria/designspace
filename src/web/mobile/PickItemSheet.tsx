import { useMemo, useState } from 'react';
import type { Platform } from '@/platform';
import { en } from '@/i18n/en';
import { buildSearchIndex, search } from '@/lib/search';
import { useTermStore } from '@/state/termStore';
import { ItemGrid } from './ItemGrid';
import { useLibraryItems } from './libraryItems';
import { Sheet } from './Sheet';

/** Chooses one item of the library: what to connect to. */
export function PickItemSheet({
  platform,
  title,
  exclude,
  onPick,
  onClose,
}: {
  platform: Platform;
  title: string;
  exclude: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const all = useLibraryItems();
  const terms = useTermStore((s) => s.terms);
  const itemTerms = useTermStore((s) => s.itemTerms);
  const items = useMemo(() => {
    const others = all.filter((i) => i.id !== exclude);
    if (!text.trim()) return others;
    const index = buildSearchIndex(others, itemTerms, terms);
    const found = search(others, itemTerms, index, { text });
    return others.filter((i) => found.has(i.id));
  }, [all, exclude, text, itemTerms, terms]);
  return (
    <Sheet title={title} onClose={onClose} full>
      <input
        type="search"
        className="ds-web-input"
        aria-label={en.mobile.searchPlaceholder}
        placeholder={en.mobile.searchPlaceholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <ItemGrid platform={platform} items={items} onOpen={onPick} empty={en.mobile.noMatches} />
    </Sheet>
  );
}
