import { useEffect } from 'react';
import type { Platform } from '@/platform/types';
import type { Engine } from '@/canvas/Engine';
import { openBlockingOverlay } from '@/app/overlayGate';
import { useEscape } from '@/app/useEscape';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { en } from '@/i18n/en';
import { SeriesHome } from './SeriesHome';
import { SeriesPage } from './SeriesPage';
import './series.css';

/** Every series, and one of them in full (docs/PATCH_4_PLAN.md, part 2). The same screen on the PC,
 * the iPad and the phone. */
export function SeriesView({ platform, engine }: { platform: Platform; engine: Engine | null }) {
  const open = usePlaygroundUiStore((s) => s.view === 'series');
  return open ? <Open platform={platform} engine={engine} /> : null;
}

function Open({ platform, engine }: { platform: Platform; engine: Engine | null }) {
  const seriesId = usePlaygroundUiStore((s) => s.seriesId);
  const series = usePlaygroundStore((s) => s.series.get(seriesId ?? ''));
  const { close, openSeries } = usePlaygroundUiStore.getState();
  useEffect(() => openBlockingOverlay('series'), []);
  const shown = series && !series.deletedAt ? series : null;
  useEscape(true, () => (shown ? openSeries() : close()), { allowWhileTyping: true });
  return (
    <section className="ds-place" aria-label={en.series.title}>
      {shown ? (
        <SeriesPage key={shown.id} platform={platform} engine={engine} series={shown} />
      ) : (
        <SeriesHome platform={platform} />
      )}
    </section>
  );
}
