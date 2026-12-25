import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Series, SeriesTemplate } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import { Button, IconButton, Toggle } from '@/design/components';
import { newId } from '@/lib/ids';
import { setSeriesTemplates } from '@/state/loadSettings';
import { useSettingsStore } from '@/state/settingsStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';

const t = en.series;

/** What every part has: its fields, what a part is called, and whether parts can be ticked off. */
export function TemplateFields({
  template,
  onChange,
}: {
  template: SeriesTemplate;
  onChange: (patch: Partial<SeriesTemplate>) => void;
}) {
  const [name, setName] = useState('');
  const set = onChange;
  function add(): void {
    if (!name.trim()) return;
    set({ fields: [...template.fields, { id: newId(), name: name.trim() }] });
    setName('');
  }
  return (
    <>
      {template.fields.map((field) => (
        <div key={field.id} className="ds-place__row">
          <input
            key={field.name}
            className="ds-field"
            aria-label={t.fieldName}
            defaultValue={field.name}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== field.name)
                set({
                  fields: template.fields.map((f) => (f === field ? { ...f, name: next } : f)),
                });
            }}
          />
          <IconButton
            icon={<X size={16} />}
            label={t.removeField(field.name)}
            onClick={() => set({ fields: template.fields.filter((f) => f !== field) })}
          />
        </div>
      ))}
      <form
        className="ds-place__row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          className="ds-field"
          value={name}
          placeholder={t.addField}
          aria-label={t.addField}
          onChange={(e) => setName(e.target.value)}
        />
        <IconButton icon={<Plus size={16} />} label={t.addField} onClick={add} />
      </form>
      <label className="ds-place__row">
        <span className="ds-place__muted">{t.partName}</span>
        <input
          key={template.partName}
          className="ds-field"
          defaultValue={template.partName}
          onBlur={(e) => {
            const partName = e.target.value.trim();
            if (partName && partName !== template.partName) set({ partName });
          }}
        />
      </label>
      <div className="ds-place__row">
        <span className="ds-place__muted">{t.canBeDone}</span>
        <Toggle
          checked={template.canBeDone}
          onChange={(canBeDone) => set({ canBeDone })}
          label={t.canBeDone}
        />
      </div>
    </>
  );
}

/** The fields of one series. What was written in a removed field is kept with the part, so undo
 * brings it back. */
export function TemplateEditor({
  platform,
  series,
  onRemove,
}: {
  platform: Platform;
  series: Series;
  onRemove: () => void;
}) {
  const { template } = series;
  function set(patch: Partial<SeriesTemplate>): void {
    void useHistoryStore
      .getState()
      .execute(
        createRowsCommand(
          platform,
          'Change fields',
          changed('series', series.id, { template: { ...template, ...patch } }),
        ),
      );
  }
  async function save(): Promise<void> {
    const own = useSettingsStore.getState().seriesTemplates;
    await setSeriesTemplates(platform, [...own, { ...template, id: newId(), name: series.name }]);
    useToastStore.getState().show(t.templateSaved);
  }

  return (
    <section className="ds-series-new" aria-label={t.fields}>
      <TemplateFields template={template} onChange={set} />
      <div className="ds-place__row">
        <Button variant="secondary" onClick={() => void save()}>
          {t.saveTemplate}
        </Button>
        <Button variant="ghost" onClick={onRemove}>
          {t.remove}
        </Button>
      </div>
    </section>
  );
}
