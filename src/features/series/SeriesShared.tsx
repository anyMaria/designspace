import type { Platform } from '@/platform/types';
import type { Series } from '@/state/types';
import { useHistoryStore } from '@/commands/history';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import {
  createAddSeriesTagCommand,
  createRemoveSeriesTagCommand,
  createSetSeriesCreatorCommand,
} from '@/commands/seriesCommands';
import type { Command } from '@/commands/types';
import { TermCombobox } from '@/design/components';
import { FACET_DOT, useTermOptions } from '@/features/details/useTermOptions';
import { useTermStore } from '@/state/termStore';
import { en } from '@/i18n/en';
import { TextField } from './PartFields';

const t = en.series;
const run = (command: Command | null): void => {
  if (command) void useHistoryStore.getState().execute(command);
};

/** What all the parts of a series have in common. */
export function SeriesShared({ platform, series }: { platform: Platform; series: Series }) {
  const terms = useTermStore((s) => s.terms);
  const tagOptions = useTermOptions('tag');
  const tags = series.termIds.flatMap((id) => terms.get(id) ?? []);
  return (
    <div className="ds-series-shared">
      <label>
        <span className="ds-place__muted">{t.creator}</span>
        <TextField
          value={series.creator}
          label={t.creator}
          onSave={(creator) => run(createSetSeriesCreatorCommand(platform, series.id, creator))}
        />
      </label>
      <label>
        <span className="ds-place__muted">{t.topic}</span>
        <TextField
          value={series.topic}
          label={t.topic}
          onSave={(topic) =>
            run(createRowsCommand(platform, 'Set topic', changed('series', series.id, { topic })))
          }
        />
      </label>
      <div>
        <span className="ds-place__muted">{t.tags}</span>
        <TermCombobox
          label={t.tags}
          dotColor={FACET_DOT.tag}
          values={tags.map((x) => x.name)}
          options={tagOptions}
          onAdd={(name) => run(createAddSeriesTagCommand(platform, series.id, name))}
          onRemove={(name) => {
            const term = tags.find((x) => x.name === name);
            if (term) run(createRemoveSeriesTagCommand(platform, series.id, term.id));
          }}
          placeholder={t.tagPlaceholder}
          newWordLabel={t.newTag}
        />
      </div>
    </div>
  );
}
