import { useEffect, useMemo, useState } from 'react';
import {
  BookPlus,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ellipsis,
  FileText,
  FolderInput,
  LibraryBig,
  LayoutGrid,
  NotebookPen,
  Palette,
  PenLine,
  Plus,
  Sparkles,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import type { Platform } from '@/platform/types';
import type { Engine } from '@/canvas/Engine';
import { openBlockingOverlay } from '@/app/overlayGate';
import { useEscape } from '@/app/useEscape';
import { createAddToBoardCommand, createRemoveFromBoardCommand } from '@/commands/boardCommands';
import { useHistoryStore } from '@/commands/history';
import {
  createCreateNotebookCommand,
  createCreatePageCommand,
  createMovePageCommand,
  createMovePageToCommand,
  createTrashPageCommand,
  nextNotebookColor,
} from '@/commands/notebookCommands';
import { changed, createRowsCommand } from '@/commands/rowCommands';
import type { Command } from '@/commands/types';
import { Button, IconButton, Menu, type MenuEntry } from '@/design/components';
import { shareWithClaude, useClaudeSwitch } from '@/features/claude/share';
import { hasDrawing, pagesByNotebook, pagesWith } from '@/lib/pages';
import { useBoardStore } from '@/state/boardStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { usePlaygroundUiStore } from '@/state/playgroundUiStore';
import { useToastStore } from '@/state/toastStore';
import type { Item, Notebook } from '@/state/types';
import { en } from '@/i18n/en';
import { CoverEditor } from './CoverEditor';
import { NotebookCover } from './NotebookCover';
import { PageEditor } from './PageEditor';
import { pageLine, pageName } from './pageName';
import '@/features/series/series.css';
import './notebook.css';

const t = en.notebook;
const run = (command: Command | null): Promise<void> =>
  command ? useHistoryStore.getState().execute(command) : Promise.resolve();

/** Beside the list there is room for a page. The same width as in notebook.css. */
const HAS_ROOM = '(min-width: 761px)';
const LAST_PAGE = 'designspace.lastPage';

function show(page: Item): void {
  usePlaygroundUiStore.getState().openPage(page.notebookId ?? '', page.id);
}

/** One tap, and there is a page to type or write on: in the notebook that is open, in the one that was
 * used last, or in a first one. */
async function startPage(platform: Platform, notebookId?: string | null): Promise<void> {
  const { notebooks } = usePlaygroundStore.getState();
  const live = [...notebooks.values()].filter((n) => !n.deletedAt);
  let id = live.find((n) => n.id === notebookId)?.id ?? lastPage()?.notebookId ?? live[0]?.id;
  if (!id) {
    const made = createCreateNotebookCommand(platform, t.firstNotebook, nextNotebookColor());
    await run(made.command);
    id = made.notebook.id;
  }
  const { command, page } = createCreatePageCommand(platform, id);
  await run(command);
  show(page);
}

/** The page that was open last, or the one that was changed last. */
function lastPage(): Item | undefined {
  const pages = [
    ...pagesByNotebook(
      useLibraryStore.getState().items,
      usePlaygroundStore.getState().notebooks,
    ).values(),
  ].flat();
  const id = localStorage.getItem(LAST_PAGE);
  return (
    pages.find((p) => p.id === id) ??
    pages.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  );
}

/** Notebooks and their pages (docs/PATCH_4_PLAN.md, part 3): the list beside the page on a PC and
 * an iPad, one after the other on a phone. */
export function NotebookView({ platform, engine }: { platform: Platform; engine: Engine | null }) {
  const open = usePlaygroundUiStore((s) => s.view === 'notebook');
  return open ? <Open platform={platform} engine={engine} /> : null;
}

function Open({ platform, engine }: { platform: Platform; engine: Engine | null }) {
  const { pageId } = usePlaygroundUiStore();
  const { close, openNotebook } = usePlaygroundUiStore.getState();
  const page = useLibraryStore((s) => s.items.get(pageId ?? ''));
  const notebook = usePlaygroundStore((s) => s.notebooks.get(page?.notebookId ?? ''));
  const shown = page && !page.deletedAt && notebook && !notebook.deletedAt ? page : null;
  useEffect(() => openBlockingOverlay('notebook'), []);
  // Beside the list, the page of last time is ready to go on with.
  useEffect(() => {
    const ui = usePlaygroundUiStore.getState();
    if (ui.pageId || ui.choosingFor.length > 0 || !window.matchMedia(HAS_ROOM).matches) return;
    const page = lastPage();
    if (page) show(page);
  }, []);
  const shownId = shown?.id;
  useEffect(() => {
    if (shownId) localStorage.setItem(LAST_PAGE, shownId);
  }, [shownId]);
  useEscape(true, close);

  return (
    <section
      className="ds-place ds-notebook"
      aria-label={t.title}
      data-page={shown ? '' : undefined}
    >
      <PageList platform={platform} openPage={shown} />
      {shown ? (
        <PageEditor
          key={shown.id}
          platform={platform}
          page={shown}
          head={
            <span className="ds-notebook__back">
              <IconButton
                icon={<ArrowLeft size={20} />}
                label={t.back}
                onClick={() => openNotebook(shown.notebookId)}
              />
            </span>
          }
          tools={
            <>
              <IconButton
                icon={<SquarePen size={20} />}
                label={t.newPage}
                onClick={() => void startPage(platform, shown.notebookId)}
              />
              <PageMenu platform={platform} engine={engine} page={shown} />
              <IconButton icon={<X size={20} />} label={en.series.close} onClick={close} />
            </>
          }
        />
      ) : (
        <div className="ds-page ds-page--none">
          <div className="ds-place__bar ds-page__bar">
            <IconButton icon={<X size={20} />} label={en.series.close} onClick={close} />
          </div>
          <Shelf platform={platform} />
          <div className="ds-place__empty">
            <p>{t.choosePage}</p>
            <Button
              variant="primary"
              icon={<SquarePen size={18} />}
              onClick={() => void startPage(platform)}
            >
              {t.newPage}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** All notebooks, closed, side by side. */
function Shelf({ platform }: { platform: Platform }) {
  const items = useLibraryStore((s) => s.items);
  const all = usePlaygroundStore((s) => s.notebooks);
  const pages = useMemo(() => pagesByNotebook(items, all), [items, all]);
  const notebooks = [...all.values()].filter((n) => !n.deletedAt).sort((a, b) => a.sort - b.sort);
  if (notebooks.length === 0) return null;
  return (
    <div className="ds-shelf" role="group" aria-label={t.shelf}>
      {notebooks.map((notebook) => {
        const its = pages.get(notebook.id) ?? [];
        return (
          <button
            key={notebook.id}
            type="button"
            aria-label={t.openNotebook(notebook.name)}
            onClick={() => (its[0] ? show(its[0]) : void startPage(platform, notebook.id))}
          >
            <NotebookCover platform={platform} notebook={notebook} large />
            <small>{t.pageCount(its.length)}</small>
          </button>
        );
      })}
    </div>
  );
}

function PageList({ platform, openPage }: { platform: Platform; openPage: Item | null }) {
  const items = useLibraryStore((s) => s.items);
  const all = usePlaygroundStore((s) => s.notebooks);
  const { notebookId, choosingFor } = usePlaygroundUiStore();
  const { close } = usePlaygroundUiStore.getState();
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  const pages = useMemo(() => pagesByNotebook(items, all), [items, all]);
  const notebooks = useMemo(
    () => [...all.values()].filter((n) => !n.deletedAt).sort((a, b) => a.sort - b.sort),
    [all],
  );
  const removed = [...all.values()].filter((n) => n.deletedAt);
  const searching = query.trim() !== '';

  async function addNotebook(): Promise<void> {
    const { command, notebook } = createCreateNotebookCommand(
      platform,
      t.newName,
      nextNotebookColor(),
    );
    await run(command);
    const { command: first, page } = createCreatePageCommand(platform, notebook.id);
    await run(first);
    show(page);
  }
  async function addPage(id: string): Promise<void> {
    const { command, page } = createCreatePageCommand(platform, id);
    await run(command);
    show(page);
  }
  return (
    <nav className="ds-notebook__list" aria-label={t.pages}>
      <div className="ds-place__bar">
        <h1 className="font-display">{t.title}</h1>
        <span className="ds-notebook__shelf">
          <IconButton
            icon={<LibraryBig size={20} />}
            label={t.shelf}
            tooltipPlacement="bottom"
            onClick={() => usePlaygroundUiStore.getState().openNotebook(null)}
          />
        </span>
        <IconButton
          icon={<BookPlus size={20} />}
          tooltipPlacement="bottom"
          label={t.newNotebook}
          onClick={() => void addNotebook()}
        />
        <span className="ds-notebook__close">
          <IconButton icon={<X size={20} />} label={en.series.close} onClick={close} />
        </span>
      </div>
      {choosingFor.length > 0 && <p className="ds-notebook__hint">{t.chooseFor}</p>}
      {notebooks.length > 0 && (
        <input
          type="search"
          className="ds-field"
          value={query}
          aria-label={t.search}
          placeholder={t.search}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="ds-notebook__scroll">
        {notebooks.length === 0 && (
          <div className="ds-place__empty">
            <p>{t.empty}</p>
            <Button
              variant="primary"
              icon={<NotebookPen size={18} />}
              onClick={() => void startPage(platform)}
            >
              {t.startWriting}
            </Button>
          </div>
        )}
        {notebooks.map((notebook) => {
          const list = pagesWith(pages.get(notebook.id) ?? [], query);
          if (searching && list.length === 0) return null;
          const isOpen = searching || !closed.has(notebook.id);
          return (
            <section key={notebook.id} aria-label={notebook.name}>
              <NotebookHead
                platform={platform}
                notebook={notebook}
                open={isOpen}
                count={list.length}
                fresh={notebook.id === notebookId && notebook.name === t.newName}
                onToggle={() =>
                  setClosed((old) => {
                    const next = new Set(old);
                    if (!next.delete(notebook.id)) next.add(notebook.id);
                    return next;
                  })
                }
                onAdd={() => void addPage(notebook.id)}
              />
              {isOpen &&
                list.map((page) => (
                  <button
                    key={page.id}
                    type="button"
                    className="ds-notebook__page"
                    aria-current={page.id === openPage?.id ? 'page' : undefined}
                    aria-label={pageName(page)}
                    onClick={() => show(page)}
                  >
                    {page.icon ? (
                      <span className="ds-notebook__icon">{page.icon}</span>
                    ) : !page.bodyText && hasDrawing(page.body) ? (
                      <PenLine size={16} aria-hidden />
                    ) : (
                      <FileText size={16} aria-hidden />
                    )}
                    <span className="ds-notebook__name">
                      <span>{pageName(page)}</span>
                      <small>{pageLine(page)}</small>
                    </span>
                  </button>
                ))}
            </section>
          );
        })}
        {removed.length > 0 && !searching && (
          <details className="ds-place__removed">
            <summary>{t.removed(removed.length)}</summary>
            {removed.map((n) => (
              <div key={n.id} className="ds-place__row">
                <span>{n.name}</span>
                <Button
                  variant="ghost"
                  onClick={() =>
                    void run(
                      createRowsCommand(
                        platform,
                        'Restore notebook',
                        changed('notebooks', n.id, { deletedAt: null }),
                      ),
                    )
                  }
                >
                  {en.series.restore}
                </Button>
              </div>
            ))}
          </details>
        )}
      </div>
    </nav>
  );
}

function NotebookHead({
  platform,
  notebook,
  open,
  count,
  fresh,
  onToggle,
  onAdd,
}: {
  platform: Platform;
  notebook: Notebook;
  open: boolean;
  count: number;
  /** Just made: its name is waiting to be written. */
  fresh: boolean;
  onToggle: () => void;
  onAdd: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [cover, setCover] = useState(false);
  const claude = useClaudeSwitch(notebook.id);
  const set = (patch: Partial<Notebook>): Promise<void> =>
    run(createRowsCommand(platform, 'Edit notebook', changed('notebooks', notebook.id, patch)));

  return (
    <div className="ds-notebook__head">
      <button
        type="button"
        className="ds-notebook__cover"
        aria-expanded={open}
        aria-label={open ? t.hidePages(notebook.name) : t.showPages(notebook.name)}
        onClick={onToggle}
      >
        <NotebookCover platform={platform} notebook={notebook} />
      </button>
      <span className="ds-notebook__what">
        <input
          key={notebook.name}
          aria-label={t.name}
          defaultValue={notebook.name}
          data-fresh={fresh || undefined}
          onFocus={(e) => fresh && e.target.select()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== notebook.name) void set({ name });
          }}
        />
        <small>{t.pageCount(count)}</small>
      </span>
      <IconButton icon={<Plus size={16} />} label={t.newPageIn(notebook.name)} onClick={onAdd} />
      <Popup
        open={menu}
        onOpen={setMenu}
        label={t.notebookMenu(notebook.name)}
        items={[
          {
            id: 'cover',
            label: t.editCover,
            icon: <Palette size={16} />,
            onSelect: () => setCover(true),
          },
          ...(claude.show
            ? [
                {
                  id: 'claude',
                  label: claude.on ? en.claude.stopSharing : en.claude.share,
                  icon: <Sparkles size={16} />,
                  onSelect: () => void shareWithClaude(platform, notebook, !claude.on),
                },
              ]
            : []),
          {
            id: 'remove',
            label: t.removeNotebook,
            icon: <Trash2 size={16} />,
            onSelect: () => {
              void set({ deletedAt: new Date().toISOString() });
              useToastStore.getState().show(t.notebookRemoved, {
                actionLabel: en.series.undo,
                onAction: () => void useHistoryStore.getState().undo(),
              });
            },
          },
        ]}
      />
      {cover && (
        <CoverEditor
          platform={platform}
          notebook={notebook}
          onChange={(patch) => void set(patch)}
          onClose={() => setCover(false)}
        />
      )}
    </div>
  );
}

function PageMenu({
  platform,
  engine,
  page,
}: {
  platform: Platform;
  engine: Engine | null;
  page: Item;
}) {
  const [menu, setMenu] = useState(false);
  const notebooks = usePlaygroundStore((s) => s.notebooks);
  const board = useBoardStore((s) => s.boards.get(s.currentBoardId ?? ''));
  const placed = useLibraryStore((s) => s.placements.has(page.id));
  const others = [...notebooks.values()].filter((n) => !n.deletedAt && n.id !== page.notebookId);
  const place = board?.kind === 'board' ? board.name : en.mobile.library;

  return (
    <Popup
      open={menu}
      onOpen={setMenu}
      label={t.pageMenu}
      items={[
        {
          id: 'board',
          label: placed ? t.takeOffPlace(place) : t.putOn(place),
          icon: <LayoutGrid size={16} />,
          disabled: !board,
          onSelect: () => {
            if (!board) return;
            if (placed) {
              void run(createRemoveFromBoardCommand(platform, board.id, [page.id]));
              useToastStore.getState().show(t.nowInNotebook(1), {
                onAction: () => void useHistoryStore.getState().undo(),
              });
              return;
            }
            const at = engine?.viewportCenter() ?? { x: 0, y: 0 };
            void run(createAddToBoardCommand(platform, board.id, page.id, at));
            useToastStore.getState().show(t.nowOn(place));
          },
        },
        {
          id: 'up',
          label: t.moveUp,
          icon: <ArrowUp size={16} />,
          onSelect: () => void run(createMovePageCommand(platform, page, -1)),
        },
        {
          id: 'down',
          label: t.moveDown,
          icon: <ArrowDown size={16} />,
          onSelect: () => void run(createMovePageCommand(platform, page, 1)),
        },
        ...others.map((n): MenuEntry => ({
          id: n.id,
          label: t.moveTo(n.name),
          icon: <FolderInput size={16} />,
          onSelect: () => void run(createMovePageToCommand(platform, page, n.id)),
        })),
        { kind: 'separator', id: 'line' },
        {
          id: 'trash',
          label: t.trashPage,
          icon: <Trash2 size={16} />,
          onSelect: () => {
            void run(createTrashPageCommand(platform, page));
            useToastStore.getState().show(t.pageTrashed, {
              actionLabel: en.series.undo,
              onAction: () => void useHistoryStore.getState().undo(),
            });
          },
        },
      ]}
    />
  );
}

function Popup({
  open,
  onOpen,
  label,
  items,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  label: string;
  items: MenuEntry[];
}) {
  useEscape(open, () => onOpen(false), { allowWhileTyping: true });
  return (
    <span className="ds-popup">
      <IconButton
        icon={<Ellipsis size={18} />}
        label={label}
        active={open}
        onClick={() => onOpen(!open)}
      />
      {open && (
        <>
          <span className="ds-popup__away" onPointerDown={() => onOpen(false)} />
          <span className="ds-popup__menu" onClick={() => onOpen(false)}>
            <Menu items={items} aria-label={label} />
          </span>
        </>
      )}
    </span>
  );
}
