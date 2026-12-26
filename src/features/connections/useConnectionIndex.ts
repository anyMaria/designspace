import { useMemo } from 'react';
import { buildConnectionIndex, type ConnectionIndex } from '@/lib/connections';
import { useSeriesOfParts } from '@/features/series/useSeries';
import { pageConnections } from '@/lib/pages';
import { useLibraryStore } from '@/state/libraryStore';
import { useTermStore } from '@/state/termStore';
import { useManualConnectionsStore } from '@/state/manualConnectionsStore';

/** The connection index for UI that explains connections (popover, hover pill). Only built while
 * `enabled`, so closed UI costs nothing. */
export function useConnectionIndex(enabled: boolean): ConnectionIndex | null {
  const items = useLibraryStore((s) => s.items);
  const itemTerms = useTermStore((s) => s.itemTerms);
  const terms = useTermStore((s) => s.terms);
  const connections = useManualConnectionsStore((s) => s.connections);
  const seriesOfPart = useSeriesOfParts();
  return useMemo(
    () =>
      enabled
        ? buildConnectionIndex(
            items.values(),
            itemTerms,
            terms,
            [...connections.values(), ...pageConnections(items.values())],
            seriesOfPart,
          )
        : null,
    [enabled, items, itemTerms, terms, connections, seriesOfPart],
  );
}
