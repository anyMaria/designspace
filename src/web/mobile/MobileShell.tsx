import { useCallback, useRef, useState } from 'react';
import { Images, Inbox, LayoutGrid, Plus, Settings } from 'lucide-react';
import type { Platform } from '@/platform';
import type { Engine } from '@/canvas/Engine';
import { switchSpace } from '@/features/boards/switchSpace';
import { ConnectionLabelDialog } from '@/features/connections/ConnectionLabelDialog';
import { FocusView } from '@/features/focus/FocusView';
import { ImportProgressCard } from '@/features/import/ImportProgressCard';
import { PdfPagePicker } from '@/features/pdfPages/PdfPagePicker';
import { DeviceSection } from '@/features/sync/DeviceSection';
import { SeriesView } from '@/features/series/SeriesView';
import { useStorageWarning } from '@/features/sync/useStorageWarning';
import { ToastHost } from '@/features/toasts/ToastHost';
import { TriageView } from '@/features/triage/TriageView';
import { en } from '@/i18n/en';
import { useLibraryStore } from '@/state/libraryStore';
import { AddSheet } from './AddSheet';
import { BoardsScreen } from './BoardsScreen';
import { InboxScreen } from './InboxScreen';
import { ItemScreen } from './ItemScreen';
import { useInboxItems } from './libraryItems';
import { LibraryScreen } from './LibraryScreen';
import { MapScreen } from './MapScreen';
import { NoteScreen } from './NoteScreen';
import './mobile.css';

type Tab = 'library' | 'boards' | 'inbox' | 'settings';

const t = en.mobile;
const ORIGIN = { x: 0, y: 0 };

/** The app on a phone: four screens and a + in between, with item pages, notes and maps on top. */
export function MobileShell({
  platform,
  libraryBoardId,
}: {
  platform: Platform;
  libraryBoardId: string;
}) {
  const [tab, setTab] = useState<Tab>('library');
  const [map, setMap] = useState(false);
  /** Item pages open one from another; going back walks the same way. */
  const [pages, setPages] = useState<string[]>([]);
  const [noteId, setNoteId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const engine = useRef<Engine | null>(null);
  const items = useLibraryStore((s) => s.items);
  const inboxCount = useInboxItems().length;
  useStorageWarning();

  const open = useCallback((id: string) => setPages((all) => [...all, id]), []);
  const setEngine = useCallback((e: Engine | null) => {
    engine.current = e;
  }, []);
  const middle = useCallback(() => engine.current?.viewportCenter() ?? ORIGIN, []);

  async function openBoard(boardId: string): Promise<void> {
    await switchSpace(platform, boardId);
    setMap(true);
  }
  async function closeMap(): Promise<void> {
    setMap(false);
    await switchSpace(platform, libraryBoardId);
  }

  const page = items.get(pages[pages.length - 1] ?? '');
  const note = items.get(noteId ?? '');
  const tabs: { id: Tab; label: string; icon: typeof Images }[] = [
    { id: 'library', label: t.library, icon: Images },
    { id: 'boards', label: t.boards, icon: LayoutGrid },
    { id: 'inbox', label: t.inbox, icon: Inbox },
    { id: 'settings', label: t.settings, icon: Settings },
  ];
  const tabButton = ({ id, label, icon: Icon }: (typeof tabs)[number]) => (
    <button
      key={id}
      type="button"
      aria-current={tab === id ? 'page' : undefined}
      onClick={() => setTab(id)}
    >
      <Icon size={22} aria-hidden />
      {label}
      {id === 'inbox' && inboxCount > 0 && <span className="ds-m-count">{inboxCount}</span>}
    </button>
  );

  return (
    <div className="ds-m">
      {tab === 'library' && <LibraryScreen platform={platform} onOpen={open} />}
      {tab === 'boards' && !map && (
        <BoardsScreen
          platform={platform}
          libraryBoardId={libraryBoardId}
          onOpen={(id) => void openBoard(id)}
        />
      )}
      {tab === 'inbox' && <InboxScreen platform={platform} onOpen={open} />}
      {tab === 'settings' && (
        <section className="ds-m-screen" aria-label={t.settings}>
          <header className="ds-m-head">
            <h1 className="font-display">{t.settings}</h1>
          </header>
          <div className="ds-m-scroll">
            <div className="ds-m-pad">
              <DeviceSection platform={platform} />
            </div>
          </div>
        </section>
      )}
      <nav className="ds-m-tabs">
        {tabs.slice(0, 2).map(tabButton)}
        <button
          type="button"
          className="ds-m-tabs__add"
          aria-label={t.add}
          onClick={() => setAdding(true)}
        >
          <Plus size={26} aria-hidden />
        </button>
        {tabs.slice(2).map(tabButton)}
      </nav>

      {map && (
        <MapScreen
          platform={platform}
          onReady={setEngine}
          onBack={() => void closeMap()}
          onOpen={open}
          onAdd={() => setAdding(true)}
        />
      )}
      <SeriesView platform={platform} engine={null} />
      {page && !page.deletedAt && (
        <ItemScreen
          key={page.id}
          platform={platform}
          item={page}
          onBack={() => setPages((all) => all.slice(0, -1))}
          onOpen={open}
          onEditNote={setNoteId}
        />
      )}
      {note && (
        <NoteScreen key={note.id} platform={platform} item={note} onClose={() => setNoteId(null)} />
      )}
      {adding && (
        <AddSheet
          platform={platform}
          middle={middle}
          onNote={(id) => {
            setAdding(false);
            setNoteId(id);
          }}
          onClose={() => setAdding(false)}
        />
      )}
      <ConnectionLabelDialog platform={platform} />
      <TriageView platform={platform} />
      <FocusView platform={platform} engine={null} />
      <PdfPagePicker />
      <ImportProgressCard />
      <ToastHost />
    </div>
  );
}
