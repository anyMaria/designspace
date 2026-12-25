import { ListVideo } from 'lucide-react';
import type { Item } from '@/state/types';
import { Button } from '@/design/components';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { en } from '@/i18n/en';
import { useSeriesIndex } from './useSeries';

/** In Details: "Part 3 of Hand poses", which opens the series. */
export function PartField({ item }: { item: Item }) {
  const index = useSeriesIndex();
  const part = usePlaygroundStore((s) => s.series_parts.get(item.partId ?? ''));
  const series = usePlaygroundStore((s) => s.series.get(part?.seriesId ?? ''));
  const parts = part ? index.parts.get(part.seriesId) : undefined;
  if (!part || !series || !parts) return null;
  const n = parts.findIndex((p) => p.id === part.id) + 1;
  return (
    <Button
      variant="secondary"
      onClick={() => usePlaygroundUiStore.getState().openSeries(series.id)}
    >
      {en.series.partOf(en.series.partLabel(series.template.partName, n), series.name)}
    </Button>
  );
}

/** In Details of several items: opens the series they are all in, such as a chosen stack. */
export function SameSeriesField({ items }: { items: Item[] }) {
  const parts = usePlaygroundStore((s) => s.series_parts);
  const all = usePlaygroundStore((s) => s.series);
  const ids = new Set(items.map((i) => parts.get(i.partId ?? '')?.seriesId));
  const series = ids.size === 1 ? all.get([...ids][0] ?? '') : undefined;
  if (!series || series.deletedAt) return null;
  return (
    <Button
      variant="secondary"
      icon={<ListVideo size={18} />}
      onClick={() => usePlaygroundUiStore.getState().openSeries(series.id)}
    >
      {en.series.openOne(series.name)}
    </Button>
  );
}
