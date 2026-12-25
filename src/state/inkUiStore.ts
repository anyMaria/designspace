import { create } from 'zustand';
import { inkStyle } from '@/design/tokens';
import type { InkTool } from './types';

export type WritingTool = InkTool | 'eraser' | 'lasso';

/** Writing on boards (Patch 4 · 4). What the owner chose is remembered by each device. */
interface InkUiState {
  /** The tool in hand; null = not writing. */
  tool: WritingTool | null;
  /** The last one, which the pen button and the Pencil start with. */
  lastTool: InkTool;
  colors: Record<InkTool, string>;
  /** Index in `inkStyle.widths`. */
  widths: Record<InkTool, number>;
  /** Off: nothing that was written shows, and the Pencil is a pointer like a finger. */
  visible: boolean;
  /** This device has a Pencil or a pen: fingers move the board and only the pen writes. */
  hasPen: boolean;
  /** Lines chosen with the lasso. */
  chosen: ReadonlySet<string>;
  setTool: (tool: WritingTool | null) => void;
  toggleWriting: () => void;
  setVisible: (visible: boolean) => void;
  setColor: (color: string) => void;
  setWidth: (width: number) => void;
  penSeen: () => void;
  choose: (ids: Iterable<string>) => void;
}

const KEY = 'designspace.ink';
type Kept = Pick<InkUiState, 'lastTool' | 'colors' | 'widths' | 'visible' | 'hasPen'>;
const START: Kept = {
  lastTool: 'pen',
  colors: { pen: inkStyle.colors[0], highlighter: inkStyle.colors[1] },
  widths: { pen: 1, highlighter: 1 },
  visible: true,
  hasPen: false,
};

function kept(): Kept {
  try {
    return { ...START, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>) };
  } catch {
    return START;
  }
}

const NONE: ReadonlySet<string> = new Set();

export const useInkUiStore = create<InkUiState>((set, get) => {
  const keep = (patch: Partial<Kept>): void => {
    set(patch);
    const { lastTool, colors, widths, visible, hasPen } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ lastTool, colors, widths, visible, hasPen }));
    } catch {
      // Private browsing: it is remembered until the app closes.
    }
  };
  /** The colour and width buttons are for the pen while the eraser or the lasso is in hand. */
  const drawing = (): InkTool => {
    const { tool, lastTool } = get();
    return tool === 'pen' || tool === 'highlighter' ? tool : lastTool;
  };
  return {
    ...kept(),
    tool: null,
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
    setColor: (color) => keep({ colors: { ...get().colors, [drawing()]: color } }),
    setWidth: (width) => keep({ widths: { ...get().widths, [drawing()]: width } }),
    penSeen: () => !get().hasPen && keep({ hasPen: true }),
    choose: (ids) => set({ chosen: new Set(ids) }),
  };
});
