import { useState, type SyntheticEvent } from 'react';
import { ListVideo, Plus, SlidersHorizontal, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Series, SeriesTemplate } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import { createCreateSeriesCommand, createMoveToSeriesCommand } from '@/commands/seriesCommands';
import type { Command } from '@/commands/types';
import { Button, IconButton, Thumb } from '@/design/components';
import { newId } from '@/lib/ids';
import { itemsOfSeries } from '@/lib/series';
import { setSeriesTemplates } from '@/state/loadSettings';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useSettingsStore } from '@/state/settingsStore';
import { en } from '@/i18n/en';
import { TemplateFields } from './TemplateEditor';
import { BUILT_IN_TEMPLATES, useTemplates } from './templates';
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
      await run(createMoveToSeriesCommand(platform, series.id, choosingFor));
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

/** A template, and starting a series with it. The owner's own can be changed here. */
function TemplateCard({
  platform,
  template,
  own,
  startOpen,
}: {
  platform: Platform;
  template: SeriesTemplate;
  own: boolean;
  startOpen: boolean;
}) {
  const [open, setOpen] = useState<'start' | 'edit' | null>(startOpen ? 'edit' : null);
  const save = (change: (list: SeriesTemplate[]) => SeriesTemplate[]): void =>
    void setSeriesTemplates(platform, change(useSettingsStore.getState().seriesTemplates));
  const set = (patch: Partial<SeriesTemplate>): void =>
    save((list) => list.map((x) => (x.id === template.id ? { ...x, ...patch } : x)));

  async function create(e: SyntheticEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    if (typeof name !== 'string' || !name.trim()) return;
    const { choosingFor, openSeries } = usePlaygroundUiStore.getState();
    const made = createCreateSeriesCommand(platform, name.trim(), template, choosingFor);
    await run(made.command);
    openSeries(made.series.id);
  }

  return (
    <li className="ds-template" aria-label={template.name}>
      <div className="ds-template__head">
        {open === 'edit' ? (
          <input
            className="ds-field"
            aria-label={t.templateName}
            defaultValue={template.name}
            autoFocus
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== template.name) set({ name });
            }}
          />
        ) : (
          <strong>{template.name}</strong>
        )}
        {own && (
          <>
            <IconButton
              icon={<SlidersHorizontal size={16} />}
              label={t.editTemplate(template.name)}
              active={open === 'edit'}
              onClick={() => setOpen(open === 'edit' ? null : 'edit')}
            />
            <IconButton
              icon={<X size={16} />}
              label={t.removeTemplate(template.name)}
              onClick={() => save((list) => list.filter((x) => x.id !== template.id))}
            />
          </>
        )}
      </div>
      {open === 'edit' ? (
        <TemplateFields template={template} onChange={set} />
      ) : (
        <span className="ds-place__muted">
          {[t.everyPart(template.partName), ...template.fields.map((f) => f.name)].join(' · ')}
        </span>
      )}
      {open === 'start' ? (
        <form className="ds-place__row" onSubmit={(e) => void create(e)}>
          <input
            className="ds-field"
            name="name"
            required
            autoFocus
            autoComplete="off"
            placeholder={t.name}
            aria-label={t.name}
          />
          <Button variant="primary" type="submit">
            {t.create}
          </Button>
        </form>
      ) : (
        <Button variant="secondary" icon={<Plus size={16} />} onClick={() => setOpen('start')}>
          {t.startWith}
        </Button>
      )}
    </li>
  );
}

/** The templates, and under them every series that was made. An item is given its series in its own
 * properties (`SeriesField`). */
export function SeriesHome({ platform }: { platform: Platform }) {
  const all = useLiveSeries();
  const everything = usePlaygroundStore((s) => s.series);
  const removed = [...everything.values()].filter((s) => s.deletedAt);
  const choosingFor = usePlaygroundUiStore((s) => s.choosingFor);
  const templates = useTemplates();
  /** A template that was just made, with its fields open. */
  const [fresh, setFresh] = useState<string | null>(null);
  const isChoosing = choosingFor.length > 0;

  function addTemplate(): void {
    const { seriesTemplates } = useSettingsStore.getState();
    const blank = { id: newId(), name: t.newTemplateName, partName: t.part, canBeDone: false };
    void setSeriesTemplates(platform, [...seriesTemplates, { ...blank, fields: [] }]);
    setFresh(blank.id);
  }

  const seriesList = all.length > 0 && (
    <section aria-labelledby="ds-all-series">
      <h2 id="ds-all-series">{t.yours}</h2>
      <div className="ds-series-grid">
        {all.map((series) => (
          <SeriesCard key={series.id} platform={platform} series={series} />
        ))}
      </div>
    </section>
  );
  return (
    <>
      <header className="ds-place__bar">
        <h1 className="font-display">{isChoosing ? t.title : t.templatesTitle}</h1>
        <IconButton
          icon={<X size={20} />}
          label={t.close}
          onClick={() => usePlaygroundUiStore.getState().close()}
        />
      </header>
      <div className="ds-place__scroll ds-series-home">
        {isChoosing && <p>{t.chooseFor(choosingFor.length)}</p>}
        {isChoosing && seriesList}
        <section aria-labelledby="ds-templates">
          <div className="ds-place__row">
            <h2 id="ds-templates">{isChoosing ? t.orNew : t.templatesTitle}</h2>
            <Button variant="ghost" icon={<Plus size={16} />} onClick={addTemplate}>
              {t.newTemplate}
            </Button>
          </div>
          {!isChoosing && <p className="ds-place__muted">{t.templatesHint}</p>}
          <ul className="ds-templates">
            {templates.map((template) => (
              <TemplateCard
                key={template.id}
                platform={platform}
                template={template}
                own={!BUILT_IN_TEMPLATES.includes(template)}
                startOpen={template.id === fresh}
              />
            ))}
          </ul>
        </section>
        {!isChoosing && seriesList}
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
