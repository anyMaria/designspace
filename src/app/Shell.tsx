import { isInLibrary } from '@/lib/boardScope';
import { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Star,
  Shuffle,
  LayoutTemplate,
  NotebookPen,
  Waypoints,
  MousePointer2,
  Hand,
  Settings as SettingsIcon,
  PanelRight,
  Download,
  Fullscreen,
  Minimize,
  PictureInPicture2,
} from 'lucide-react';
import type { Platform, LibraryInfo } from '@/platform';
import { useUiStore } from '@/state/uiStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useGlobalShortcuts } from './useGlobalShortcuts';
import { toggleFullscreen } from './fullscreen';
import { FullscreenExitPill } from './FullscreenExitPill';
import { useSoftLimitNotice } from './useSoftLimitNotice';
import { useUndoRedoShortcuts } from '@/commands/useUndoRedoShortcuts';
import { CanvasView } from '@/canvas/CanvasView';
import { CanvasHoverOverlay } from '@/canvas/CanvasHoverOverlay';
import { CropMode } from '@/features/crop/CropMode';
import { TrashView } from '@/features/trash/TrashView';
import { ColorStudio } from '@/features/colorStudio/ColorStudio';
import { ThoughtBubbleOverlay } from '@/canvas/ThoughtBubbleOverlay';
import type { Engine } from '@/canvas/Engine';
import { useEngineBindings } from '@/canvas/useEngineBindings';
import { useCanvasShortcuts } from '@/canvas/useCanvasShortcuts';
import { useContextMenu } from '@/canvas/useContextMenu';
import { ContextMenu } from '@/canvas/ContextMenu';
import { ZoomMenu } from '@/canvas/ZoomMenu';
import { Minimap } from '@/canvas/Minimap';
import { AlignBar } from '@/canvas/AlignBar';
import { useFocusViewBinding } from '@/canvas/useFocusViewBinding';
import { PdfPagePicker } from '@/features/pdfPages/PdfPagePicker';
import { FocusView } from '@/features/focus/FocusView';
import { useDropAndPaste } from '@/features/import/useDropAndPaste';
import { useListDragToBoard } from '@/features/list/useListDragToBoard';
import { AddMenu } from '@/features/import/AddMenu';
import { DropOverlay } from '@/features/import/DropOverlay';
import { ImportProgressCard } from '@/features/import/ImportProgressCard';
import { DownloadsCard } from '@/features/downloads/DownloadsCard';
import { QuickAdd } from '@/features/quickAdd/QuickAdd';
import { setQuickAdd } from '@/features/quickAdd/addData';
import { SeriesView } from '@/features/series/SeriesView';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useInkUiStore } from '@/state/inkUiStore';
import { InkBar, InkButtons, useInkBoard } from '@/features/ink/InkControls';
import { NotebookView } from '@/features/notebook/NotebookView';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { ToastHost } from '@/features/toasts/ToastHost';
import { useAddMenuStore } from '@/state/addMenuStore';
import { DetailsPanel } from '@/features/details/DetailsPanel';
import { FontCollectionDetails } from '@/features/details/FontCollectionDetails';
import { PaletteEditor } from '@/features/palettes/PaletteEditor';
import { NoteDetails } from '@/features/notes/NoteDetails';
import { ActionsPanel } from '@/features/actions/ActionsPanel';
import { useActions } from '@/features/actions/useActions';
import { BulkDetailsPanel } from '@/features/details/BulkDetailsPanel';
import { TriageView } from '@/features/triage/TriageView';
import { openInboxTriage } from '@/features/triage/openInboxTriage';
import { triggerRediscover } from '@/features/rediscover/triggerRediscover';
import { ShortcutListOverlay } from '@/features/shortcuts/ShortcutListOverlay';
import { SearchBar } from '@/features/search/SearchBar';
import { useSearchBinding } from '@/canvas/useSearchBinding';
import { useConnectionsBinding } from '@/canvas/useConnectionsBinding';
import { useManualConnectionsBinding } from '@/canvas/useManualConnectionsBinding';
import { ConnectionTooltip } from '@/features/connections/ConnectionTooltip';
import { ConnectionsPopover } from '@/features/connections/ConnectionsPopover';
import { ThumbnailDialog } from '@/features/details/ThumbnailDialog';
import { ConnectionLabelDialog } from '@/features/connections/ConnectionLabelDialog';
import { useConnectionsUiStore } from '@/state/connectionsUiStore';
import { useSearchStore, isFilterActive } from '@/state/searchStore';
import { ListPanel } from '@/features/list/ListPanel';
import { useListStore } from '@/state/listStore';
import { SpaceSwitcher } from '@/features/boards/SpaceSwitcher';
import { BoardsGallery } from '@/features/boards/BoardsGallery';
import { useBoardStore } from '@/state/boardStore';
import { useBoardUiStore } from '@/state/boardUiStore';
import { useNoteCanvasBinding } from '@/canvas/useNoteCanvasBinding';
import { OverviewOverlay } from '@/features/overview/OverviewOverlay';
import { DescriptionPanel } from '@/features/description/DescriptionPanel';
import { NoteEditor } from '@/features/notes/NoteEditor';
import { ExportDialog } from '@/features/export/ExportDialog';
import { useExportUiStore } from '@/state/exportUiStore';
import { SuggestionsTray } from '@/features/boards/SuggestionsTray';
import {
  Dock,
  DockDivider,
  IconButton,
  Panel,
  Tabs,
  EmptyState,
  Button,
} from '@/design/components';
import { useEscape } from '@/app/useEscape';
import { en } from '@/i18n/en';
import { useStorageWarning } from '@/features/sync/useStorageWarning';
import { SettingsDialog } from '@/features/settings/SettingsDialog';

export interface ShellProps {
  platform: Platform;
  library: LibraryInfo;
  libraryBoardId: string;
  benchCount: number | null;
}

export function Shell({ platform, library, libraryBoardId, benchCount }: ShellProps) {
  useGlobalShortcuts(platform);
  useUndoRedoShortcuts();
  useSoftLimitNotice();
  useStorageWarning();
  const tool = useUiStore((s) => s.tool);
  const setTool = useUiStore((s) => s.setTool);
  const wheelMode = useUiStore((s) => s.wheelMode);
  const panelOpen = useUiStore((s) => s.panelOpen);
  const togglePanel = useUiStore((s) => s.togglePanel);
  const panelTab = useUiStore((s) => s.panelTab);
  const { count: actionCount } = useActions();
  const setPanelTab = useUiStore((s) => s.setPanelTab);
  const minimapOpen = useUiStore((s) => s.minimapOpen);
  const fullscreen = useUiStore((s) => s.fullscreen);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const [engine, setEngine] = useState<Engine | null>(null);
  const placementCount = useLibraryStore((s) => s.placements.size);
  const currentBoardId = useBoardStore((s) => s.currentBoardId);
  const boards = useBoardStore((s) => s.boards);
  const isLibraryBoard = boards.get(currentBoardId ?? '')?.kind !== 'board';
  const selection = useLibraryStore((s) => s.selection);
  const items = useLibraryStore((s) => s.items);
  const selectedItem = selection.size === 1 ? (items.get([...selection][0]) ?? null) : null;
  const selectedItems = useMemo(
    () => (selection.size > 1 ? [...selection].map((id) => items.get(id)).filter((i) => !!i) : []),
    [selection, items],
  );
  const inboxCount = useMemo(
    () => [...items.values()].filter((i) => !i.deletedAt && !i.sortedAt && isInLibrary(i)).length,
    [items],
  );

  useEffect(() => {
    useLibraryStore.getState().setLibraryBoardId(libraryBoardId);
  }, [libraryBoardId]);

  // Selecting an item switches the panel to Details — §2.9 ("Click → select on the canvas...
  // the panel switches to Details"), extended here to canvas selection generally since the List
  // panel's own click-to-select doesn't exist until it does (M2-8).
  useEffect(() => {
    // Only notes selected: stay where you are (a note isn't classified, so Details has little to
    // show). Anything else switches to Details.
    const { items: all } = useLibraryStore.getState();
    if ([...selection].some((id) => all.get(id)?.kind !== 'note')) setPanelTab('details');
  }, [selection, setPanelTab]);

  useEngineBindings(engine, platform);
  useCanvasShortcuts(engine, platform);
  useInkBoard(engine, platform);
  // Writing needs the middle of an empty board, where the hint is.
  const writing = useInkUiStore((s) => s.tool !== null);
  const hasInk = usePlaygroundStore((s) => s.ink.size > 0) || writing;
  const { dragOver } = useDropAndPaste(engine, platform);
  useListDragToBoard(engine, platform);
  const { menu: contextMenu, close: closeContextMenu } = useContextMenu(engine);
  useFocusViewBinding(engine);
  useNoteCanvasBinding(engine, platform);
  useSearchBinding(engine);
  useConnectionsBinding(engine);
  useManualConnectionsBinding(engine, platform);
  const favoritesOnly = useSearchStore((s) => !!s.filter.favorite);
  const searchFilterActive = useSearchStore((s) => isFilterActive(s.filter));
  const listExpanded = useListStore((s) => s.expanded);
  useEscape(listExpanded, () => useListStore.getState().setExpanded(false), {
    allowWhileTyping: true,
  });

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <CanvasView
        tool={tool}
        wheelMode={wheelMode}
        benchCount={benchCount}
        onEngineReady={setEngine}
      />
      <CanvasHoverOverlay engine={engine} />
      <CropMode engine={engine} platform={platform} />
      <TrashView platform={platform} />
      <ColorStudio platform={platform} engine={engine} />
      <ThoughtBubbleOverlay engine={engine} />

      {/* Library map / Board empty state — §2.14 */}
      {placementCount === 0 && !benchCount && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <div style={{ pointerEvents: 'auto' }}>
            {isLibraryBoard ? (
              <EmptyState
                title={en.emptyStates.libraryMap}
                action={
                  <Button
                    variant="primary"
                    onClick={() => useAddMenuStore.getState().setOpen(true)}
                  >
                    + Add
                  </Button>
                }
              />
            ) : (
              !hasInk && <EmptyState title={en.emptyStates.board} />
            )}
          </div>
        </div>
      )}

      {/* Top-left: space switcher, Inbox chip, Rediscover — §2.1 */}
      <div
        style={{
          position: 'absolute',
          top: 'var(--space-4)',
          left: 'var(--space-4)',
          zIndex: 1,
          display: 'flex',
          gap: 'var(--space-2)',
        }}
      >
        <SpaceSwitcher platform={platform} libraryBoardId={libraryBoardId} />
        {inboxCount > 0 && (
          <button
            type="button"
            className="ds-panel"
            style={{
              padding: 'var(--space-2) var(--space-4)',
              border: 'none',
              cursor: 'pointer',
              font: 'inherit',
              color: 'inherit',
            }}
            onClick={openInboxTriage}
          >
            {en.inbox.chip(inboxCount)}
          </button>
        )}
        <IconButton
          icon={<NotebookPen size={20} strokeWidth={1.75} />}
          label={en.notebook.open}
          tooltipPlacement="bottom"
          onClick={() => usePlaygroundUiStore.getState().openNotebook()}
        />
        <IconButton
          icon={<LayoutTemplate size={20} strokeWidth={1.75} />}
          label={en.series.open}
          tooltipPlacement="bottom"
          onClick={() => usePlaygroundUiStore.getState().openSeries()}
        />
        <IconButton
          icon={<Shuffle size={20} strokeWidth={1.75} />}
          label={en.rediscover}
          shortcut="R"
          tooltipPlacement="bottom"
          onClick={() => triggerRediscover(engine)}
        />
      </div>

      {/* Top-right: Settings, Panel toggle — §2.1 */}
      <div
        style={{
          position: 'absolute',
          top: 'var(--space-4)',
          right: 'var(--space-4)',
          zIndex: 1,
          display: 'flex',
          gap: 'var(--space-2)',
        }}
      >
        {platform.kind !== 'web' && (
          <IconButton
            icon={
              fullscreen ? (
                <Minimize size={20} strokeWidth={1.75} />
              ) : (
                <Fullscreen size={20} strokeWidth={1.75} />
              )
            }
            label={fullscreen ? en.fullscreen.exit : en.fullscreen.enter}
            shortcut="F11"
            tooltipPlacement="bottom"
            onClick={() => void toggleFullscreen(platform)}
          />
        )}
        {platform.kind !== 'web' && (
          <IconButton
            icon={<PictureInPicture2 size={20} strokeWidth={1.75} />}
            label={en.quickAdd.open}
            shortcut="Ctrl+Shift+Space"
            tooltipPlacement="bottom"
            onClick={() => void setQuickAdd(platform, true)}
          />
        )}
        <IconButton
          icon={<Download size={20} strokeWidth={1.75} />}
          label={en.export.action}
          tooltipPlacement="bottom"
          onClick={() => useExportUiStore.getState().setOpen(true)}
        />
        <IconButton
          icon={<SettingsIcon size={20} strokeWidth={1.75} />}
          label={en.settings.title}
          shortcut="Ctrl+,"
          tooltipPlacement="bottom"
          onClick={() => setSettingsOpen(true)}
        />
        <IconButton
          icon={<PanelRight size={20} strokeWidth={1.75} />}
          label={en.panel.list}
          shortcut="L"
          tooltipPlacement="bottom"
          active={panelOpen}
          onClick={togglePanel}
        />
      </div>

      {/* Bottom-center dock (and, above it while a board with a source filter is open, the
          suggestions tray — §2.11) — §2.1 */}
      <div
        className={panelOpen ? 'ds-dock-place ds-dock-place--beside' : 'ds-dock-place'}
        style={{
          position: 'absolute',
          bottom: 'var(--space-4)',
          zIndex: 1,
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 'var(--space-2)',
        }}
      >
        <SuggestionsTray platform={platform} />
        <InkBar platform={platform} />
        <Dock>
          <AddMenu platform={platform} engine={engine} />
          <IconButton
            icon={<Star size={20} strokeWidth={1.75} />}
            label={en.search.favoritesToggle}
            active={favoritesOnly}
            onClick={() => useSearchStore.getState().toggleFavorite()}
          />
          <span style={{ position: 'relative' }}>
            <IconButton
              icon={<Search size={20} strokeWidth={1.75} />}
              label={en.dock.search}
              shortcut="Ctrl+K"
              onClick={() => useSearchStore.getState().open()}
            />
            {searchFilterActive && (
              <span
                aria-hidden
                style={{
                  position: 'absolute',
                  top: 2,
                  right: 2,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--accent)',
                  pointerEvents: 'none',
                }}
              />
            )}
          </span>
          <span style={{ position: 'relative' }}>
            <IconButton
              icon={<Waypoints size={20} strokeWidth={1.75} />}
              label={en.dock.connections}
              shortcut="C"
              active={useConnectionsUiStore((s) => s.isOpen)}
              onClick={() => useConnectionsUiStore.getState().toggle()}
            />
            <ConnectionsPopover />
          </span>
          <DockDivider />
          <IconButton
            icon={<MousePointer2 size={20} strokeWidth={1.75} />}
            label={en.dock.selectTool}
            shortcut="V"
            active={tool === 'select'}
            onClick={() => setTool('select')}
          />
          <IconButton
            icon={<Hand size={20} strokeWidth={1.75} />}
            label={en.dock.handTool}
            shortcut="H"
            active={tool === 'hand'}
            onClick={() => setTool('hand')}
          />
          <InkButtons />
          <DockDivider />
          <ZoomMenu engine={engine} />
        </Dock>
      </div>

      {/* Bottom-left: minimap — §2.1 */}
      {minimapOpen && engine && (
        <Panel
          className="ds-minimap-place"
          style={{
            position: 'absolute',
            bottom: 'var(--space-4)',
            left: 'var(--space-4)',
            zIndex: 1,
            padding: 0,
          }}
        >
          <Minimap engine={engine} />
        </Panel>
      )}

      {/* Right panel — §2.1, §2.6, §2.9 (content lands in M2) */}
      {panelOpen && (
        <Panel
          style={{
            position: 'absolute',
            top: 'calc(var(--space-4) + var(--hit-target-min) + var(--space-2))',
            right: 'var(--space-4)',
            bottom: 'var(--space-4)',
            zIndex: 1,
            width: 320,
            display: 'flex',
            flexDirection: 'column',
            padding: 'var(--space-4)',
            gap: 'var(--space-4)',
          }}
        >
          <Tabs
            aria-label="Panel"
            tabs={[
              { id: 'list', label: en.panel.list },
              { id: 'details', label: en.panel.details },
              { id: 'actions', label: `${en.actions.tab} ${actionCount}` },
            ]}
            value={panelTab}
            onChange={setPanelTab}
          />
          {panelTab === 'actions' ? (
            <ActionsPanel platform={platform} engine={engine} />
          ) : panelTab === 'list' ? (
            listExpanded ? (
              <div
                style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <p style={{ color: 'var(--text-3)', textAlign: 'center' }}>{en.list.expand}…</p>
              </div>
            ) : (
              <ListPanel platform={platform} engine={engine} />
            )
          ) : selectedItems.length > 1 ? (
            <BulkDetailsPanel platform={platform} items={selectedItems} />
          ) : selectedItem?.kind === 'note' ? (
            <NoteDetails platform={platform} item={selectedItem} />
          ) : selectedItem?.kind === 'font' && selectedItem.fontCollection ? (
            <FontCollectionDetails platform={platform} item={selectedItem} />
          ) : selectedItem?.kind === 'swatch' ? (
            <PaletteEditor platform={platform} item={selectedItem} />
          ) : selectedItem ? (
            <DetailsPanel platform={platform} item={selectedItem} />
          ) : (
            <div
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <p style={{ color: 'var(--text-3)', textAlign: 'center' }}>{en.details.empty}</p>
            </div>
          )}
        </Panel>
      )}

      {/* "Expand" — a full-window gallery, independent of the docked panel's own open state
          (§2.9) — uses the same <ListPanel>, which only ever measures its own container. */}
      {listExpanded && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 15,
            background: 'var(--canvas)',
            display: 'flex',
            flexDirection: 'column',
            padding: 'var(--space-6)',
          }}
        >
          <ListPanel platform={platform} engine={engine} />
        </div>
      )}

      {settingsOpen && (
        <SettingsDialog
          platform={platform}
          library={library}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {dragOver && <DropOverlay />}
      <div className="ds-progress-cards" data-beside={panelOpen || undefined}>
        <DownloadsCard platform={platform} />
        <ImportProgressCard />
      </div>
      <AlignBar engine={engine} platform={platform} />
      <FullscreenExitPill platform={platform} />
      <SeriesView platform={platform} engine={engine} />
      <NotebookView platform={platform} engine={engine} />
      <ToastHost />
      <QuickAdd platform={platform} engine={engine} libraryBoardId={libraryBoardId} />
      {contextMenu && (
        <ContextMenu
          state={contextMenu}
          engine={engine}
          platform={platform}
          onClose={closeContextMenu}
        />
      )}
      <FocusView platform={platform} engine={engine} />
      <PdfPagePicker />
      <DescriptionPanel platform={platform} engine={engine} />
      <OverviewOverlay platform={platform} engine={engine} />
      <NoteEditor platform={platform} engine={engine} />
      <TriageView platform={platform} />
      {useBoardUiStore((s) => s.galleryOpen) && <BoardsGallery platform={platform} />}
      <SearchBar engine={engine} platform={platform} />
      <ShortcutListOverlay />
      <ConnectionTooltip engine={engine} />
      <ConnectionLabelDialog platform={platform} />
      <ThumbnailDialog platform={platform} />
      {engine && <ExportDialog platform={platform} engine={engine} />}
    </div>
  );
}
