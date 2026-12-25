import { create } from 'zustand';
import { inkStyle } from '@/design/tokens';
import type { InkTool } from './types';

export type WritingTool = InkTool | 'eraser' | 'lasso';
/** The whole line, or only what the eraser goes over. */
export type EraserMode = 'line' | 'part';

/** Nothing is chosen with a loop on a page. */
export type PageTool = Exclude<WritingTool, 'lasso'>;

/** Writing on boards (Patch 4 · 4). What the owner chose is remembered by each device. */
interface InkUiState {
  /** The tool in hand; null = not writing. */
  tool: WritingTool | null;
  /** The last one, which the pen button and the Pencil start with. */
  lastTool: InkTool;
  colors: Record<InkTool, string>;
  /** Index in `inkStyle.widths`. */
  widths: Record<InkTool | 'eraser', number>;
  eraserMode: EraserMode;
  /** Off: nothing that was written shows, and the Pencil is a pointer like a finger. */
  visible: boolean;
  /** This device has a Pencil or a pen: fingers move the board and only the pen writes. */
  hasPen: boolean;
  /** Lines chosen with the lasso. */
  chosen: ReadonlySet<string>;
  /** The tool in hand on a notebook page. */
  pageTool: PageTool | null;
  setTool: (tool: WritingTool | null) => void;
  toggleWriting: () => void;
  setVisible: (visible: boolean) => void;
  setColor: (color: string) => void;
  setWidth: (width: number) => void;
  setEraserMode: (mode: EraserMode) => void;
  setPageTool: (tool: PageTool | null) => void;
  penSeen: () => void;
  choose: (ids: Iterable<string>) => void;
}

const KEY = 'designspace.ink';
type Kept = Pick<
  InkUiState,
  'lastTool' | 'colors' | 'widths' | 'eraserMode' | 'visible' | 'hasPen'
>;
const START: Kept = {
  lastTool: 'pen',
  colors: { pen: inkStyle.colors[0], highlighter: inkStyle.colors[1] },
  widths: { pen: 1, highlighter: 1, eraser: 1 },
  eraserMode: 'line',
  visible: true,
  hasPen: false,
};

function kept(): Kept {
  try {
    const old = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>;
    return { ...START, ...old, widths: { ...START.widths, ...old.widths } };
  } catch {
    return START;
  }
}

const NONE: ReadonlySet<string> = new Set();

export const useInkUiStore = create<InkUiState>((set, get) => {
  const keep = (patch: Partial<Kept>): void => {
    set(patch);
    const { lastTool, colors, widths, eraserMode, visible, hasPen } = get();
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ lastTool, colors, widths, eraserMode, visible, hasPen }),
      );
    } catch {
      // Private browsing: it is remembered until the app closes.
    }
  };
  return {
    ...kept(),
    tool: null,
    pageTool: null,
    chosen: NONE,
    setTool: (tool) => {
      set({ tool, chosen: NONE });
      if (tool === 'pen' || tool === 'highlighter') keep({ lastTool: tool });
      // Writing what can't be seen makes no sense.
      if (tool && !get().visible) keep({ visible: true });
    },
    toggleWriting: () => {
      const { tool, lastTool, setTool } = get();
      setTool(tool ? null : lastTool);
    },
    setVisible: (visible) => {
      if (!visible) set({ tool: null, chosen: NONE });
      keep({ visible });
    },
    // The colours are for the pen while the eraser or the lasso is in hand; the eraser has widths.
    setColor: (color) => keep({ colors: { ...get().colors, [get().lastTool]: color } }),
    setWidth: (width) => {
      const { tool, pageTool, lastTool, widths } = get();
      const what = (pageTool ?? tool) === 'eraser' ? 'eraser' : lastTool;
      keep({ widths: { ...widths, [what]: width } });
    },
    setEraserMode: (eraserMode) => keep({ eraserMode }),
    setPageTool: (pageTool) => {
      set({ pageTool });
      if (pageTool === 'pen' || pageTool === 'highlighter') keep({ lastTool: pageTool });
    },
    penSeen: () => !get().hasPen && keep({ hasPen: true }),
    choose: (ids) => set({ chosen: new Set(ids) }),
  };
});
