import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import { useEscape } from '@/app/useEscape';
import { Button, IconButton, Thumb } from '@/design/components';
import { isInLibrary } from '@/lib/boardScope';
import { kindLabelOf } from '@/lib/kindMeta';
import { buildSearchIndex, search } from '@/lib/search';
import { useLibraryStore } from '@/state/libraryStore';
import { useTermStore } from '@/state/termStore';
import { en } from '@/i18n/en';

const MOST = 120;

/** Chooses items of the library to put on a page. */
export function LibraryPicker({
  platform,
  onPick,
  onClose,
  pictureOnly = false,
}: {
  platform: Platform;
  /** One item that has a picture, chosen with one tap. */
  pictureOnly?: boolean;
  onPick: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const items = useLibraryStore((s) => s.items);
  const terms = useTermStore((s) => s.terms);
  const itemTerms = useTermStore((s) => s.itemTerms);
  useEscape(true, onClose, { allowWhileTyping: true });

  const found = useMemo(() => {
    const all = [...items.values()]
      .filter((i) => !i.deletedAt && isInLibrary(i))
      .filter((i) => !pictureOnly || (['image', 'video'].includes(i.kind) && i.status === 'ok'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!text.trim()) return all.slice(0, MOST);
    const matches = search(all, itemTerms, buildSearchIndex(all, itemTerms, terms), { text });
    return all.filter((i) => matches.has(i.id)).slice(0, MOST);
  }, [items, terms, itemTerms, text, pictureOnly]);

  return (
    <div className="ds-picker" role="dialog" aria-label={en.notebook.blocks.library}>
      <div className="ds-place__bar">
        <input
          type="search"
          className="ds-field"
          autoFocus
          aria-label={en.mobile.searchPlaceholder}
          placeholder={en.mobile.searchPlaceholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {!pictureOnly && (
          <Button variant="primary" disabled={chosen.length === 0} onClick={() => onPick(chosen)}>
            {en.notebook.addChosen(chosen.length)}
          </Button>
        )}
        <IconButton icon={<X size={20} />} label={en.series.close} onClick={onClose} />
      </div>
      <div className="ds-picker__grid">
        {found.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={chosen.includes(item.id)}
            aria-label={item.title || kindLabelOf(item)}
            onClick={() => {
              if (pictureOnly) return onPick([item.id]);
              setChosen((old) =>
                old.includes(item.id) ? old.filter((id) => id !== item.id) : [...old, item.id],
              );
            }}
          >
            <Thumb
              platform={platform}
              item={item}
              size={512}
              enabled={item.status === 'ok' && (item.kind !== 'link' || !!item.coverPath)}
            />
            <span>{item.title || item.bodyText?.split('\n')[0]}</span>
          </button>
        ))}
        {found.length === 0 && <p className="ds-place__muted">{en.mobile.noMatches}</p>}
      </div>
    </div>
  );
}
