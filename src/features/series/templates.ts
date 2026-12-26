import { useMemo } from 'react';
import { en } from '@/i18n/en';
import { useSettingsStore } from '@/state/settingsStore';
import type { SeriesTemplate } from '@/state/types';

const t = en.series.templates;

const fields = (names: readonly string[]) => names.map((name, i) => ({ id: `f${i + 1}`, name }));

export const BUILT_IN_TEMPLATES: SeriesTemplate[] = [
  {
    id: 'educational',
    name: t.educational.name,
    partName: t.educational.part,
    canBeDone: false,
    fields: fields(t.educational.fields),
  },
  {
    id: 'tutorial',
    name: t.tutorial.name,
    partName: t.tutorial.part,
    canBeDone: true,
    fields: fields(t.tutorial.fields),
  },
  {
    id: 'style',
    name: t.style.name,
    partName: t.style.part,
    canBeDone: false,
    fields: fields(t.style.fields),
  },
];

/** The built-in ones, and the owner's own. */
export function useTemplates(): SeriesTemplate[] {
  const own = useSettingsStore((s) => s.seriesTemplates);
  return useMemo(() => [...BUILT_IN_TEMPLATES, ...own], [own]);
}
