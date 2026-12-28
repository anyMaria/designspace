import type { Platform } from '@/platform/types';
import type { Series, SeriesPart } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { en } from '@/i18n/en';

/** Saves when the field is left, like every field in Details. */
export function TextField({
  value,
  label,
  onSave,
  lines = false,
  hint = false,
}: {
  value: string;
  label: string;
  onSave: (value: string) => void;
  lines?: boolean;
  /** Shows the label inside the empty field, where no other text names it. */
  hint?: boolean;
}) {
  const props = {
    className: 'ds-field',
    defaultValue: value,
    'aria-label': label,
    placeholder: hint ? label : undefined,
    onBlur: (e: { target: { value: string } }) => {
      if (e.target.value.trim() !== value) onSave(e.target.value.trim());
    },
  };
  return lines ? <textarea key={value} rows={2} {...props} /> : <input key={value} {...props} />;
}

/** What the series' template asks of every part: on the series' page, in an item's properties and
 * in Quick add. */
export function PartFields({
  platform,
  series,
  part,
  label,
}: {
  platform: Platform;
  series: Series;
  part: SeriesPart;
  /** "Part 3" */
  label: string;
}) {
  function save(fieldId: string, text: string): void {
    const notes = usePlaygroundStore.getState().series_parts.get(part.id)?.notes ?? part.notes;
    void useHistoryStore
      .getState()
      .execute(
        createRowsCommand(
          platform,
          `Edit ${label}`,
          changed('series_parts', part.id, { notes: { ...notes, [fieldId]: text } }),
        ),
      );
  }
  return (
    <div className="ds-part__fields">
      {series.template.fields.map((field) => (
        <label key={field.id}>
          <span className="ds-place__muted">{field.name}</span>
          <TextField
            lines
            value={part.notes[field.id] ?? ''}
            label={field.name}
            onSave={(text) => save(field.id, text)}
          />
        </label>
      ))}
      {series.template.fields.length === 0 && (
        <span className="ds-place__muted">{en.series.noFields}</span>
      )}
    </div>
  );
}
