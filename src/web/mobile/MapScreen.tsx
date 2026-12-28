import { useEffect, useState } from 'react';
import { ArrowLeft, Maximize2, Plus } from 'lucide-react';
import type { Platform } from '@/platform';
import { CanvasView } from '@/canvas/CanvasView';
import type { Engine } from '@/canvas/Engine';
import { useConnectionsBinding } from '@/canvas/useConnectionsBinding';
import { useEngineBindings } from '@/canvas/useEngineBindings';
import { useManualConnectionsBinding } from '@/canvas/useManualConnectionsBinding';
import { IconButton } from '@/design/components';
import { openStack } from '@/features/series/openSeries';
import { InkBar, InkButtons, useInkBoard } from '@/features/ink/InkControls';
import { en } from '@/i18n/en';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ItemActionsBar } from './ItemActionsBar';

/** The map or a board on a phone: move around with a finger, zoom with two, tap to choose, tap
 * again to open. Something that is chosen can be dragged. */
export function MapScreen({
  platform,
  onReady,
  onBack,
  onOpen,
  onAdd,
}: {
  platform: Platform;
  onReady: (engine: Engine | null) => void;
  onBack: () => void;
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  const [engine, setEngine] = useState<Engine | null>(null);
  const board = useBoardStore((s) => s.boards.get(s.currentBoardId ?? ''));
  const selection = useLibraryStore((s) => s.selection);
  useEngineBindings(engine, platform);
  useConnectionsBinding(engine);
  useInkBoard(engine, platform);
  useManualConnectionsBinding(engine, platform);

  useEffect(() => {
    onReady(engine);
    return () => onReady(null);
  }, [engine, onReady]);
  useEffect(() => {
    if (!engine) return;
    return engine.on('dblclick', (id) => id && !openStack(id) && onOpen(id));
  }, [engine, onOpen]);
  useEffect(() => {
    // The cards arrive with the first frame.
    if (!engine) return;
    const frame = requestAnimationFrame(() => engine.zoomToFit(true));
    return () => cancelAnimationFrame(frame);
  }, [engine]);

  const name = board?.kind === 'board' ? board.name : en.mobile.library;
  const selected = selection.size === 1 ? [...selection][0] : null;
  return (
    <section className="ds-m-page" aria-label={name}>
      <header className="ds-m-bar">
        <IconButton icon={<ArrowLeft size={20} />} label={en.mobile.back} onClick={onBack} />
        <span className="ds-m-bar__title">{name}</span>
        <InkButtons />
        <IconButton
          icon={<Maximize2 size={20} />}
          label={en.mobile.showAll}
          onClick={() => engine?.zoomToFit()}
        />
        <IconButton icon={<Plus size={20} />} label={en.mobile.add} onClick={onAdd} />
      </header>
      <div className="ds-m-map">
        <CanvasView tool="select" wheelMode="zoom" onEngineReady={setEngine} />
        <div className="ds-m-ink">
          <InkBar platform={platform} />
        </div>
        {selected && (
          <ItemActionsBar platform={platform} engine={engine} itemId={selected} onOpen={onOpen} />
        )}
      </div>
    </section>
  );
}
