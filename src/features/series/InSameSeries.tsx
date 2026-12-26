import type { Platform } from '@/platform/types';
import { Thumb } from '@/design/components';
import { openItem } from '@/features/notebook/openItem';
import { kindLabelOf } from '@/lib/kindMeta';
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { Item } from '@/state/types';
import { en } from '@/i18n/en';
import { useSeriesIndex } from './useSeries';
import './series.css';

/** The other parts of the series an item is in. Tapping one opens it. */
export function InSameSeries({ platform, item }: { platform: Platform; item: Item }) {
  const index = useSeriesIndex();
  const { series, series_parts } = usePlaygroundStore();
  const mine = series.get(series_parts.get(item.partId ?? '')?.seriesId ?? '');
  if (!mine || mine.deletedAt) return null;
  const all = (index.parts.get(mine.id) ?? []).flatMap((part, i) =>
    (index.items.get(part.id) ?? []).map((other) => ({
      item: other,
      label: en.series.partLabel(mine.template.partName, i + 1),
    })),
  );
  if (all.length < 2) return null;
  return (
    <ul className="ds-same-series" aria-label={en.series.inSame(mine.name)}>
      {all.map(({ item: other, label }) => (
        <li key={other.id}>
          <button
            type="button"
            aria-current={other.id === item.id || undefined}
            aria-label={`${label}: ${other.title || kindLabelOf(other)}`}
            onClick={() => openItem(other.id)}
          >
            <span className="ds-same-series__thumb">
              <Thumb
                platform={platform}
                item={other}
                size={128}
                enabled={other.status === 'ok' && (other.kind !== 'link' || !!other.coverPath)}
              />
            </span>
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}
