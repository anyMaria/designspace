import { useEffect, useRef } from 'react';
import {
  Eraser,
  Eye,
  EyeOff,
  Highlighter,
  LassoSelect,
  Pencil,
  PenLine,
  Plus,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { Engine } from '@/canvas/Engine';
import type { Platform } from '@/platform/types';
import { isBlockingOverlayOpen } from '@/app/overlayGate';
import { useEscape } from '@/app/useEscape';
import { useHistoryStore } from '@/commands/history';
import { IconButton } from '@/design/components';
import { inkStyle } from '@/design/tokens';
import { isTypingTarget } from '@/lib/isTypingTarget';
import { useInkUiStore, type WritingTool } from '@/state/inkUiStore';
import { setInkColors } from '@/state/loadSettings';
import { usePlaygroundStore } from '@/state/playgroundStore';
import { useSettingsStore } from '@/state/settingsStore';
import { en } from '@/i18n/en';
import { attachInkBoard, colorChosen, removeChosen } from './inkBoard';
import './ink.css';

const t = en.ink;

/** Writing on the open space (docs/PATCH_4_PLAN.md, part 4): makes the map take ink. */
export function useInkBoard(engine: Engine | null, platform: Platform): void {
  useEffect(() => (engine ? attachInkBoard(platform, engine) : undefined), [engine, platform]);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key.toLowerCase() !== 'w' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target) || isBlockingOverlayOpen()) return;
      const { visible, setVisible, toggleWriting } = useInkUiStore.getState();
      if (e.shiftKey) setVisible(!visible);
      else toggleWriting();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/** The pen, and the one button that hides or shows everything that was written. */
export function InkButtons() {
  const tool = useInkUiStore((s) => s.tool);
  const visible = useInkUiStore((s) => s.visible);
  const hasInk = usePlaygroundStore((s) => s.ink.size > 0);
  const { toggleWriting, setVisible } = useInkUiStore.getState();
  return (
    <>
      <IconButton
        icon={<PenLine size={20} strokeWidth={1.75} />}
        label={t.write}
        shortcut="W"
        active={tool !== null}
        onClick={toggleWriting}
      />
      {(hasInk || tool || !visible) && (
        <IconButton
          icon={
            visible ? <Eye size={20} strokeWidth={1.75} /> : <EyeOff size={20} strokeWidth={1.75} />
          }
          label={visible ? t.hide : t.show}
          shortcut="Shift+W"
          onClick={() => setVisible(!visible)}
        />
      )}
    </>
  );
}

const TOOLS: { id: WritingTool; label: string; icon: typeof Pencil }[] = [
  { id: 'pen', label: t.pen, icon: Pencil },
  { id: 'highlighter', label: t.highlighter, icon: Highlighter },
  { id: 'eraser', label: t.eraser, icon: Eraser },
  { id: 'lasso', label: t.lasso, icon: LassoSelect },
];

/** The tools, colours and widths, while writing on a board. */
export function InkBar({ platform }: { platform: Platform }) {
  const { tool, lastTool, chosen } = useInkUiStore();
  const { setTool } = useInkUiStore.getState();
  useEscape(tool !== null, () => setTool(null));
  if (!tool) return null;
  return (
    <InkTools
      platform={platform}
      tools={TOOLS.map((x) => x.id)}
      tool={tool}
      onTool={setTool}
      onColor={(color) => {
        if (chosen.size > 0) colorChosen(platform, color);
        else if (tool !== lastTool) setTool(lastTool);
      }}
      onUndo={() => void useHistoryStore.getState().undo()}
      onRemove={chosen.size > 0 ? () => removeChosen(platform) : undefined}
      onDone={() => setTool(null)}
    />
  );
}

/** The bar itself, on a board and on a notebook page. */
export function InkTools({
  platform,
  tools,
  tool,
  onTool,
  onColor,
  onUndo,
  onRemove,
  onDone,
}: {
  platform: Platform;
  tools: WritingTool[];
  tool: WritingTool;
  onTool: (tool: WritingTool) => void;
  /** After it was chosen for the pen. */
  onColor?: (color: string) => void;
  onUndo: () => void;
  onRemove?: () => void;
  onDone: () => void;
}) {
  const { lastTool, widths, eraserMode } = useInkUiStore();
  const { setWidth, setEraserMode } = useInkUiStore.getState();
  const what = tool === 'eraser' ? 'eraser' : lastTool;
  return (
    <div className="ds-ink-bar" role="toolbar" aria-label={t.tools}>
      <div className="ds-ink-bar__group">
        {TOOLS.filter((x) => tools.includes(x.id)).map(({ id, label, icon: Icon }) => (
          <IconButton
            key={id}
            icon={<Icon size={18} />}
            label={label}
            active={tool === id}
            onClick={() => onTool(id)}
          />
        ))}
      </div>
      {tool === 'eraser' ? (
        <div className="ds-ink-bar__group" role="group" aria-label={t.eraserMode}>
          {(['line', 'part'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="ds-ink-bar__mode"
              aria-pressed={mode === eraserMode}
              onClick={() => setEraserMode(mode)}
            >
              {t.eraserModes[mode]}
            </button>
          ))}
        </div>
      ) : (
        <InkColors platform={platform} onColor={onColor} />
      )}
      {/* These two go to the next row together. */}
      <div className="ds-ink-bar__group ds-ink-bar__group--last">
        <div className="ds-ink-bar__group">
          {inkStyle.widths[what].map((w, i) => (
            <button
              key={w}
              type="button"
              className="ds-ink-bar__width"
              aria-label={t.widths[i]}
              aria-pressed={i === widths[what]}
              onClick={() => setWidth(i)}
            >
              <span style={{ height: 3 + i * 4 }} />
            </button>
          ))}
        </div>
        <div className="ds-ink-bar__group">
          {onRemove && (
            <IconButton icon={<Trash2 size={18} />} label={t.remove} onClick={onRemove} />
          )}
          <IconButton icon={<Undo2 size={18} />} label={en.series.undo} onClick={onUndo} />
          <IconButton icon={<X size={18} />} label={t.done} onClick={onDone} />
        </div>
      </div>
    </div>
  );
}

/** While a colour is being chosen, each device tells every one that the finger passes. */
const CHOSEN_MS = 400;

/** The colours of the app, the owner's own, and one more. */
function InkColors({
  platform,
  onColor,
}: {
  platform: Platform;
  onColor?: (color: string) => void;
}) {
  const color = useInkUiStore((s) => s.colors[s.lastTool]);
  const own = useSettingsStore((s) => s.inkColors);
  /** The one that the open colour picker added: the next one it tells takes its place. */
  const adding = useRef<string | null>(null);
  const timer = useRef(0);
  const known: readonly string[] = inkStyle.colors;
  const isNow = (c: string): boolean => c.toLowerCase() === color.toLowerCase();

  function choose(c: string): void {
    useInkUiStore.getState().setColor(c);
    onColor?.(c);
  }
  function pick(c: string): void {
    useInkUiStore.getState().setColor(c);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      onColor?.(c);
      const hex = c.toUpperCase();
      const list = useSettingsStore.getState().inkColors;
      if (known.includes(c.toLowerCase()) || list.includes(hex)) return;
      void setInkColors(platform, [hex, ...list.filter((x) => x !== adding.current)]);
      adding.current = hex;
    }, CHOSEN_MS);
  }

  return (
    <div className="ds-ink-bar__group ds-ink-bar__group--colors">
      {[...known, ...own].map((c, i) => (
        <button
          key={c}
          type="button"
          className="ds-ink-bar__color"
          aria-label={t.colors[i] ?? t.ownColor(c)}
          aria-pressed={isNow(c)}
          style={{ background: c }}
          onClick={() => choose(c)}
        />
      ))}
      <label className="ds-ink-bar__color ds-ink-bar__color--new" title={t.newColor}>
        <Plus size={16} aria-hidden />
        <input
          type="color"
          aria-label={t.newColor}
          value={color.toLowerCase()}
          onClick={() => (adding.current = null)}
          onChange={(e) => pick(e.target.value)}
        />
      </label>
      {own.some(isNow) && (
        <button
          type="button"
          className="ds-ink-bar__forget"
          onClick={() => {
            void setInkColors(
              platform,
              own.filter((c) => !isNow(c)),
            );
            useInkUiStore.getState().setColor(known[0]);
          }}
        >
          {t.removeColor}
        </button>
      )}
    </div>
  );
}
