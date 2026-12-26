import { useMemo, useState } from 'react';
import { ListVideo, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Item, SeriesTemplate } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import {
  createCreateSeriesCommand,
  createMoveToSeriesCommand,
  createTakeOutOfSeriesCommand,
} from '@/commands/seriesCommands';
import type { Command } from '@/commands/types';
import { Chip, TermCombobox } from '@/design/components';
import type { TermOption } from '@/lib/termMatch';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';
import { PartFields } from './PartFields';
import { useTemplates } from './templates';
import { useLiveSeries, useSeriesIndex } from './useSeries';
import '@/features/notebook/notebook.css';
import './series.css';

const t = en.series;
const run = (command: Command): void => void useHistoryStore.getState().execute(command);

/** Several at once: says so, with the way back beside it. */
async function join(command: Command, name: string, n: number): Promise<void> {
  const history = useHistoryStore.getState();
  await history.execute(command);
  if (n < 2 || useHistoryStore.getState().past.at(-1) !== command) return;
  useToastStore.getState().show(t.joined(n, name), {
    actionLabel: t.undo,
    onAction: () => void history.undo(),
  });
}

/** In an item's properties, or in those of several: the series it is a part of, or a field to choose
 * one or start a new one (docs/PATCH_4_PLAN.md, part 5). */
export function SeriesField({ platform, items }: { platform: Platform; items: Item[] }) {
  const index = useSeriesIndex();
  const all = useLiveSeries();
  const parts = usePlaygroundStore((s) => s.series_parts);
  const templates = useTemplates();
  /** The name of a new series that still needs its template. */
  const [name, setName] = useState<string | null>(null);
  const options = useMemo(
    () =>
      all.map((s): TermOption => ({
        id: s.id,
        name: s.name,
        count: index.parts.get(s.id)?.length ?? 0,
      })),
    [all, index],
  );
  const ids = items.map((i) => i.id);

  const seriesIds = new Set(items.map((i) => parts.get(i.partId ?? '')?.seriesId));
  const series = seriesIds.size === 1 ? all.find((s) => seriesIds.has(s.id)) : undefined;
  if (series) {
    const its = index.parts.get(series.id) ?? [];
    const n = its.findIndex((p) => p.id === items[0].partId);
    const own = n >= 0 ? its[n] : undefined;
    const label = t.partLabel(series.template.partName, n + 1);
    return (
      <div className="ds-linked">
        <span className="ds-linked__row">
          <button
            type="button"
            className="ds-linked__open"
            aria-label={items.length > 1 ? t.openOne(series.name) : undefined}
            onClick={() => usePlaygroundUiStore.getState().openSeries(series.id)}
          >
            <ListVideo size={16} aria-hidden />
            <span>{items.length > 1 ? series.name : t.partOf(label, series.name)}</span>
          </button>
          <button
            type="button"
            className="ds-linked__remove"
            aria-label={t.takeOut(series.name)}
            onClick={() => run(createTakeOutOfSeriesCommand(platform, ids))}
          >
            <X size={14} aria-hidden />
          </button>
        </span>
        {own && items.every((i) => i.partId === own.id) && (
          <PartFields platform={platform} series={series} part={own} label={label} />
        )}
      </div>
    );
  }

  function create(template: SeriesTemplate): void {
    if (name)
      void join(createCreateSeriesCommand(platform, name, template, ids).command, name, ids.length);
    setName(null);
  }
  if (name !== null)
    return (
      <div className="ds-linked" role="group" aria-label={t.chooseTemplate}>
        <span className="ds-linked__hint">{t.chooseTemplateFor(name)}</span>
        <div className="ds-linked__templates">
          {templates.map((template) => (
            <Chip key={template.id} onClick={() => create(template)}>
              {template.name}
            </Chip>
          ))}
          <button type="button" className="ds-chip" onClick={() => setName(null)}>
            {t.cancel}
          </button>
        </div>
      </div>
    );

  return (
    <TermCombobox
      label={t.title}
      values={[]}
      options={options}
      onAdd={(chosen) => {
        const known = all.find((s) => s.name === chosen);
        if (known)
          void join(createMoveToSeriesCommand(platform, known.id, ids), known.name, ids.length);
        else setName(chosen);
      }}
      onRemove={() => undefined}
      placeholder={t.choosePlaceholder}
      dotColor="var(--accent)"
      newWordLabel={t.newWord}
    />
  );
}
