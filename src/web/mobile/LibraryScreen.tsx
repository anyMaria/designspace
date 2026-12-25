import { Search, Settings, Star, X } from 'lucide-react';
import type { Platform } from '@/platform';
import { IconButton } from '@/design/components';
import { FoundPages } from '@/features/notebook/PageChips';
import { en } from '@/i18n/en';
import { isFilterActive, useSearchStore } from '@/state/searchStore';
import type { ItemKind } from '@/state/types';
import { ItemGrid } from './ItemGrid';
import { useFoundItems } from './libraryItems';

const KINDS: ItemKind[] = ['image', 'video', 'pdf', 'link', 'font', 'note', 'swatch'];
const t = en.mobile;

export function LibraryScreen({
  platform,
  onOpen,
  onSettings,
}: {
  platform: Platform;
  onOpen: (id: string) => void;
  onSettings: () => void;
}) {
  const filter = useSearchStore((s) => s.filter);
  const { setText, toggleFavorite, toggleKind, clearFilter } = useSearchStore.getState();
  const items = useFoundItems();
  const active = isFilterActive(filter);

  return (
    <section className="ds-m-screen" aria-label={t.library}>
      <div className="ds-m-top">
        <div className="ds-m-search">
          <Search size={18} aria-hidden />
          <input
            type="search"
            enterKeyHint="search"
            aria-label={t.searchPlaceholder}
            placeholder={t.searchPlaceholder}
            value={filter.text ?? ''}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          {filter.text && (
            <button type="button" aria-label={t.close} onClick={() => setText('')}>
              <X size={18} />
            </button>
          )}
        </div>
        <IconButton icon={<Settings size={20} />} label={t.settings} onClick={onSettings} />
      </div>
      <div className="ds-m-chips">
        <button type="button" className="ds-chip" aria-pressed={!active} onClick={clearFilter}>
          {t.all}
        </button>
        <button
          type="button"
          className="ds-chip"
          aria-pressed={!!filter.favorite}
          onClick={toggleFavorite}
        >
          <Star size={13} aria-hidden />
          {t.favorite}
        </button>
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className="ds-chip"
            aria-pressed={!!filter.kinds?.includes(kind)}
            onClick={() => toggleKind(kind)}
          >
            {en.kind[kind]}
          </button>
        ))}
      </div>
      <div className="ds-m-found">
        <FoundPages />
      </div>
      <ItemGrid
        platform={platform}
        items={items}
        onOpen={onOpen}
        empty={active ? t.noMatches : t.empty}
      />
    </section>
  );
}
