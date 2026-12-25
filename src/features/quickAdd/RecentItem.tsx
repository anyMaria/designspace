import { useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Trash2 } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Item } from '@/state/types';
import { createSetItemFieldCommand, createTrashCommand } from '@/commands/itemCommands';
import { useHistoryStore } from '@/commands/history';
import { IconButton, Thumb } from '@/design/components';
import { SourceLine } from '@/features/details/SourceLine';
import { LinkFiles } from '@/features/downloads/LinkFiles';
import { TextField } from '@/features/series/PartFields';
import { SeriesField } from '@/features/series/SeriesField';
import { useThumbnailStore } from '@/state/thumbnailStore';
import { en } from '@/i18n/en';

const text = en.quickAdd;

/** One thing that was just added, with room to write down why, and everything its series asks. */
export function RecentItem({
  platform,
  items,
  isOpen,
  beside,
  onToggle,
}: {
  platform: Platform;
  items: Item[];
  isOpen: boolean;
  /** Its details are shown next to the list instead of under it. */
  beside: boolean;
  onToggle: () => void;
}) {
  const [item] = items;
  const [why, setWhy] = useState(item.why ?? '');
  const title = item.title || item.bodyText || en.kind[item.kind];
  const execute = useHistoryStore((s) => s.execute);
  const isNote = item.kind === 'note';

  function save(field: 'why' | 'title', value: string): void {
    const next = value.trim() || (field === 'title' ? '' : null);
    if (next !== (item[field] ?? null))
      void execute(createSetItemFieldCommand(platform, item.id, field, next));
  }

  const picture = (
    <Thumb platform={platform} item={item} size={128} enabled={item.status === 'ok'} />
  );
  return (
    <li
      className="ds-quick__item"
      data-item-id={item.id}
      data-current={(isOpen && beside) || undefined}
    >
      <div className="ds-quick__row">
        {item.kind === 'video' && item.status === 'ok' ? (
          <button
            type="button"
            className="ds-quick__thumb"
            aria-label={en.thumbnail.choose}
            title={en.thumbnail.choose}
            onClick={() => useThumbnailStore.getState().open(item.id)}
          >
            {picture}
          </button>
        ) : (
          <span className="ds-quick__thumb">{picture}</span>
        )}
        <div className="ds-quick__text">
          <span className="ds-quick__title">
            {title}
            {items.length > 1 && ` ${text.andMore(items.length - 1)}`}
          </span>
          {!isNote && (
            <input
              className="ds-field"
              value={why}
              placeholder={text.why}
              aria-label={text.whyFor(title)}
              onChange={(e) => setWhy(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={() => save('why', why)}
            />
          )}
        </div>
        {!isNote && (
          <IconButton
            icon={
              beside ? (
                <ChevronRight size={16} />
              ) : isOpen ? (
                <ChevronUp size={16} />
              ) : (
                <ChevronDown size={16} />
              )
            }
            label={text.details(title)}
            aria-expanded={isOpen}
            onClick={onToggle}
          />
        )}
        <IconButton
          icon={<Trash2 size={16} strokeWidth={1.75} />}
          label={text.remove(title)}
          onClick={() =>
            void execute(
              createTrashCommand(
                platform,
                items.map((i) => i.id),
              ),
            )
          }
        />
      </div>
      {item.kind === 'link' && <LinkFiles platform={platform} item={item} />}
      {isOpen && !beside && !isNote && (
        <div className="ds-quick__more">
          <SourceLine caption platform={platform} item={item} />
          <label>
            <span className="ds-quick__hint">{text.titleField}</span>
            <TextField
              value={item.title}
              label={text.titleField}
              onSave={(value) => save('title', value)}
            />
          </label>
          <div>
            <span className="ds-quick__hint">{en.series.title}</span>
            <SeriesField platform={platform} items={items} />
          </div>
        </div>
      )}
    </li>
  );
}
