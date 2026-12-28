import { useState } from 'react';
import type { Platform } from '@/platform/types';
import type { SeriesTemplate } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { createCreateSeriesCommand } from '@/commands/seriesCommands';
import { Button, Chip } from '@/design/components';
import { SeriesShared } from '@/features/series/SeriesShared';
import { useTemplates } from '@/features/series/templates';
import { useLiveSeries } from '@/features/series/useSeries';
import { useQuickAddStore } from '@/state/quickAddStore';
import { en } from '@/i18n/en';
import '@/features/series/series.css';

const t = en.series;
const NEW = 'new';
const choose = (seriesId: string | null): void => useQuickAddStore.setState({ seriesId });

/** The series that everything added now becomes a part of, and what is true for all of it. */
export function QuickSeries({ platform }: { platform: Platform }) {
  const seriesId = useQuickAddStore((s) => s.seriesId);
  const all = useLiveSeries();
  const templates = useTemplates();
  const [name, setName] = useState<string | null>(null);
  const series = all.find((s) => s.id === seriesId);

  async function create(template: SeriesTemplate): Promise<void> {
    if (!name?.trim()) return;
    const made = createCreateSeriesCommand(platform, name.trim(), template);
    await useHistoryStore.getState().execute(made.command);
    choose(made.series.id);
    setName(null);
  }

  return (
    <div className="ds-quick__series">
      <label className="ds-quick__bar">
        <span className="ds-quick__hint">{t.addingTo}</span>
        <select
          className="ds-field"
          value={name !== null ? NEW : (series?.id ?? '')}
          onChange={(e) => {
            const { value } = e.target;
            setName(value === NEW ? '' : null);
            choose(value === NEW ? null : value || null);
          }}
        >
          <option value="">{t.noSeries}</option>
          {all.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
          <option value={NEW}>{en.quickAdd.newSeries}</option>
        </select>
      </label>
      {name !== null && (
        <>
          <input
            className="ds-field"
            autoFocus
            value={name}
            placeholder={t.name}
            aria-label={t.name}
            onChange={(e) => setName(e.target.value)}
          />
          {name.trim() && (
            <div className="ds-linked__templates" role="group" aria-label={t.chooseTemplate}>
              <span className="ds-quick__hint">{t.chooseTemplateFor(name.trim())}</span>
              {templates.map((template) => (
                <Chip key={template.id} onClick={() => void create(template)}>
                  {template.name}
                </Chip>
              ))}
            </div>
          )}
          <Button variant="ghost" onClick={() => setName(null)}>
            {t.cancel}
          </Button>
        </>
      )}
      {series && (
        <details>
          <summary className="ds-quick__hint">{en.quickAdd.aboutSeries(series.name)}</summary>
          <SeriesShared key={series.id} platform={platform} series={series} />
        </details>
      )}
    </div>
  );
}
