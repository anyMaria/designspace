import { useState, type SyntheticEvent } from 'react';
import { ListVideo, Plus, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Series } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import { createAddPartsCommand, createCreateSeriesCommand } from '@/commands/seriesCommands';
import type { Command } from '@/commands/types';
import { Button, IconButton, Thumb } from '@/design/components';
import { itemsOfSeries } from '@/lib/series';
import { setSeriesTemplates } from '@/state/loadSettings';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useSettingsStore } from '@/state/settingsStore';
import { en } from '@/i18n/en';
import { BUILT_IN_TEMPLATES } from './templates';
import { useLiveSeries, useSeriesIndex } from './useSeries';

const t = en.series;
const run = (command: Command) => useHistoryStore.getState().execute(command);

function SeriesCard({ platform, series }: { platform: Platform; series: Series }) {
  const index = useSeriesIndex();
  const choosingFor = usePlaygroundUiStore((s) => s.choosingFor);
  const parts = index.parts.get(series.id) ?? [];
  const covers = itemsOfSeries(index, series.id).slice(0, 4);
  const { template } = series;

  async function open(): Promise<void> {
    if (choosingFor.length > 0)
      await run(
        createAddPartsCommand(
          platform,
          series.id,
          choosingFor.map((id) => [id]),
        ),
      );
    usePlaygroundUiStore.getState().openSeries(series.id);
  }

  return (
    <button type="button" className="ds-series-card" onClick={() => void open()}>
      <span className={`ds-series-card__cover ds-series-card__cover--${covers.length}`}>
        {covers.map((item) => (
          <Thumb
            key={item.id}
            platform={platform}
            item={item}
            size={512}
            enabled={item.status === 'ok'}
          />
        ))}
        {covers.length === 0 && <ListVideo size={28} aria-hidden />}
      </span>
      <strong>{series.name}</strong>
      <span className="ds-place__muted">
        {template.canBeDone && parts.length > 0
          ? t.doneOf(parts.filter((p) => p.done).length, parts.length)
          : t.parts(parts.length, template.partName)}
      </span>
    </button>
  );
}

function NewSeries({ platform, onClose }: { platform: Platform; onClose: () => void }) {
  const own = useSettingsStore((s) => s.seriesTemplates);
  const [chosen, setChosen] = useState(BUILT_IN_TEMPLATES[0].id);
  const templates = [...BUILT_IN_TEMPLATES, ...own];

  async function create(e: SyntheticEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    const template = templates.find((x) => x.id === chosen) ?? BUILT_IN_TEMPLATES[0];
    if (typeof name !== 'string' || !name.trim()) return;
    const { choosingFor, openSeries } = usePlaygroundUiStore.getState();
    const { command, series } = createCreateSeriesCommand(
      platform,
      name.trim(),
      template,
      choosingFor,
    );
    await run(command);
    onClose();
    openSeries(series.id);
  }

  return (
    <form className="ds-series-new" onSubmit={(e) => void create(e)}>
      <input
        className="ds-field"
        name="name"
        required
        autoFocus
        autoComplete="off"
        placeholder={t.name}
        aria-label={t.name}
      />
      <fieldset>
        <legend>{t.chooseTemplate}</legend>
        {templates.map((template) => (
          <label key={template.id} className="ds-series-template">
            <input
              type="radio"
              name="template"
              value={template.id}
              checked={chosen === template.id}
              onChange={() => setChosen(template.id)}
            />
            <span>
              <strong>{template.name}</strong>
              <span className="ds-place__muted">
                {template.fields.map((f) => f.name).join(' · ')}
              </span>
            </span>
            {own.includes(template) && (
              <IconButton
                icon={<X size={16} />}
                label={t.removeTemplate(template.name)}
                onClick={() =>
                  void setSeriesTemplates(
                    platform,
                    own.filter((x) => x !== template),
                  )
                }
              />
            )}
          </label>
        ))}
      </fieldset>
      <div className="ds-place__row">
        <Button variant="primary" type="submit">
          {t.create}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

export function SeriesHome({ platform }: { platform: Platform }) {
  const all = useLiveSeries();
  const everything = usePlaygroundStore((s) => s.series);
  const removed = [...everything.values()].filter((s) => s.deletedAt);
  const choosingFor = usePlaygroundUiStore((s) => s.choosingFor);
  const [making, setMaking] = useState(choosingFor.length > 0 && all.length === 0);

  return (
    <>
      <header className="ds-place__bar">
        <h1 className="font-display">{t.title}</h1>
        <Button variant="primary" icon={<Plus size={18} />} onClick={() => setMaking(true)}>
          {t.new}
        </Button>
        <IconButton
          icon={<X size={20} />}
          label={t.close}
          onClick={() => usePlaygroundUiStore.getState().close()}
        />
      </header>
      <div className="ds-place__scroll">
        {choosingFor.length > 0 && <p>{t.chooseFor(choosingFor.length)}</p>}
        {making && <NewSeries platform={platform} onClose={() => setMaking(false)} />}
        {all.length === 0 && !making && <p className="ds-place__empty">{t.empty}</p>}
        <div className="ds-series-grid">
          {all.map((series) => (
            <SeriesCard key={series.id} platform={platform} series={series} />
          ))}
        </div>
        {removed.length > 0 && (
          <details className="ds-place__removed">
            <summary>{t.removedList(removed.length)}</summary>
            {removed.map((series) => (
              <div key={series.id} className="ds-place__row">
                <span>{series.name}</span>
                <Button
                  variant="ghost"
                  onClick={() =>
                    void run(
                      createRowsCommand(
                        platform,
                        'Restore series',
                        changed('series', series.id, { deletedAt: null }),
                      ),
                    )
                  }
                >
                  {t.restore}
                </Button>
              </div>
            ))}
          </details>
        )}
      </div>
    </>
  );
}
