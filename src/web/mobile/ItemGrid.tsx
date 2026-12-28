import { useEffect, useState, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Platform } from '@/platform';
import { ListTile } from '@/features/list/ListTile';
import { kindLabelOf } from '@/lib/kindMeta';
import type { Item } from '@/state/types';
import { useElementWidth } from './useElementWidth';

const TILE = 118;
const GAP = 4;

/** Square tiles that scroll smoothly however many there are. */
export function ItemGrid({
  platform,
  items,
  onOpen,
  header,
  empty,
}: {
  platform: Platform;
  items: Item[];
  onOpen: (id: string) => void;
  header?: ReactNode;
  empty: string;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(scroller);
  const columns = Math.max(3, Math.floor((width + GAP) / (TILE + GAP)));
  const size = width > 0 ? (width - GAP * (columns - 1)) / columns : TILE;
  const virtualizer = useVirtualizer({
    count: Math.ceil(items.length / columns),
    getScrollElement: () => scroller,
    estimateSize: () => size + GAP,
    overscan: 4,
  });
  // The tile size is known only after the first measurement, and changes when the phone turns.
  useEffect(() => virtualizer.measure(), [virtualizer, size]);

  return (
    <div ref={setScroller} className="ds-m-scroll">
      {header}
      {items.length === 0 ? (
        <p className="ds-m-empty">{empty}</p>
      ) : (
        <div style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: size,
                transform: `translateY(${row.start}px)`,
                display: 'grid',
                gridTemplateColumns: `repeat(${columns}, 1fr)`,
                gap: GAP,
              }}
            >
              {items.slice(row.index * columns, (row.index + 1) * columns).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="ds-m-tile"
                  aria-label={item.title || item.bodyText?.slice(0, 60) || kindLabelOf(item)}
                  onClick={() => onOpen(item.id)}
                >
                  <ListTile platform={platform} item={item} thumb={512} />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
