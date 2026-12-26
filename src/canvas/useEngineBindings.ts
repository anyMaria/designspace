import { swatchColorsOf } from '@/lib/palette';
import { useEffect } from 'react';
import type { Engine } from './Engine';
import { itemToCard } from './itemCards';
import type { Platform } from '@/platform/types';
import { useLibraryStore } from '@/state/libraryStore';
import { useHistoryStore } from '@/commands/history';
import { createMoveItemsCommand, createResizeItemCommand } from '@/commands/itemCommands';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useSettingsStore } from '@/state/settingsStore';
import { areSeriesStacked, seriesOnMap } from '@/features/series/seriesOnMap';
import { useConnectionsUiStore } from '@/state/connectionsUiStore';
import { useToastStore } from '@/state/toastStore';
import { en } from '@/i18n/en';

/** Clipboard access can be denied (permissions, non-secure context — this is expected and not
 * actionable by the owner, e.g. it's denied by default in a headless CI browser) — silently
 * ignored, matching `design/components/Swatch.tsx`'s own copy button exactly (no `logger.error`,
 * which would otherwise fail every e2e test's "no console errors" assertion in CI). The swatch
 * selection still shows the toast either way. */
async function copySwatchHex(platform: Platform, hex: string): Promise<void> {
  try {
    await platform.clipboard.writeText(hex);
  } catch {
    // Nothing to do — see doc comment above.
  }
}

/** Wires the engine to the library store and the undo/redo history — §4.6, §4.11. Selecting on
 * the canvas updates the store (and vice versa, e.g. Ctrl+A); drags and resizes commit exactly
 * one command on pointer-up. */
export function useEngineBindings(engine: Engine | null, platform: Platform): void {
  useEffect(() => {
    if (!engine) return;

    function syncCards() {
      const { items, placements } = useLibraryStore.getState();
      const { badges, stacks } = seriesOnMap();
      const behind = new Set([...stacks.values()].flat());
      const cards = [];
      for (const [id, placement] of placements) {
        const item = items.get(id);
        if (item && !item.deletedAt && !behind.has(id)) {
          const parentZ = placement.parentId ? placements.get(placement.parentId)?.z : undefined;
          const card = itemToCard(item, placement, platform, parentZ);
          card.badge = badges.get(id);
          card.stacked = stacks.get(id);
          cards.push(card);
        }
      }
      engine?.setLibraryItems(cards);
    }
    syncCards();
    const unsubscribeLibrary = useLibraryStore.subscribe(syncCards);
    const unsubscribeSeries = usePlaygroundStore.subscribe((state, prev) => {
      if (
        state.series !== prev.series ||
        state.series_parts !== prev.series_parts ||
        state.notebooks !== prev.notebooks
      )
        syncCards();
    });
    let stacked = areSeriesStacked();
    const syncStacks = (): void => {
      if (stacked === areSeriesStacked()) return;
      stacked = !stacked;
      syncCards();
    };
    const unsubscribeConnections = useConnectionsUiStore.subscribe(syncStacks);
    const unsubscribeSettings = useSettingsStore.subscribe(syncStacks);
    const unsubscribeCards = (): void => {
      unsubscribeLibrary();
      unsubscribeSeries();
      unsubscribeConnections();
      unsubscribeSettings();
    };

    engine.setSelection([...useLibraryStore.getState().selection]);
    const unsubscribeSelection = useLibraryStore.subscribe((state, prev) => {
      if (state.selection !== prev.selection) engine.setSelection([...state.selection]);
    });

    const offSelect = engine.on('select', (shown) => {
      // Choosing a stack chooses the whole series.
      const { stacks } = seriesOnMap();
      const ids = shown.flatMap((id) => [id, ...(stacks.get(id) ?? [])]);
      useLibraryStore.getState().setSelection(ids);
      // "Click copies the HEX" (§2.11's Swatch spec) — only a single-swatch selection, so
      // marquee-selecting a swatch along with other items doesn't silently overwrite the
      // clipboard with just one of them.
      if (ids.length === 1) {
        const item = useLibraryStore.getState().items.get(ids[0]);
        // A palette (several colours) copies nothing on select: click a cell for that (below).
        if (item?.kind === 'swatch' && item.color && swatchColorsOf(item).length <= 1) {
          void copySwatchHex(platform, item.color);
          useToastStore.getState().show(en.swatches.copied(item.color));
        }
      }
    });
    const offCell = engine.on('swatchCellClick', (id, index) => {
      const item = useLibraryStore.getState().items.get(id);
      const hex = item ? swatchColorsOf(item)[index]?.hex : undefined;
      if (!hex) return;
      void copySwatchHex(platform, hex);
      useToastStore.getState().show(en.swatches.copied(hex));
    });
    const offMove = engine.on('move', (updates) => {
      // What is behind a stack goes along with it.
      const { stacks } = seriesOnMap();
      const { placements } = useLibraryStore.getState();
      const all = updates.flatMap((update) => {
        const from = placements.get(update.id);
        const behind = from ? (stacks.get(update.id) ?? []) : [];
        return [
          update,
          ...behind.flatMap((id) => {
            const p = placements.get(id);
            return p && from
              ? [{ id, x: p.x + update.x - from.x, y: p.y + update.y - from.y }]
              : [];
          }),
        ];
      });
      void useHistoryStore.getState().execute(createMoveItemsCommand(platform, all));
    });
    const offResize = engine.on('resize', (update) => {
      void useHistoryStore.getState().execute(createResizeItemCommand(platform, update));
    });

    return () => {
      unsubscribeCards();
      unsubscribeSelection();
      offSelect();
      offMove();
      offCell();
      offResize();
    };
  }, [engine, platform]);
}
