import { useEffect } from 'react';
import {
  Eraser,
  Eye,
  EyeOff,
  Highlighter,
  LassoSelect,
  Pencil,
  PenLine,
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
import { usePlaygroundStore } from '@/state/playgroundStore';
import type { InkTool } from '@/state/types';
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
  const { tool, lastTool, colors, widths, chosen } = useInkUiStore();
  const { setTool, setColor, setWidth } = useInkUiStore.getState();
  useEscape(tool !== null, () => setTool(null));
  if (!tool) return null;
  const drawing = tool === 'pen' || tool === 'highlighter' ? tool : lastTool;
  return (
    <InkTools
      tools={TOOLS.map((x) => x.id)}
      tool={tool}
      drawing={drawing}
      color={colors[drawing]}
      width={widths[drawing]}
      onTool={setTool}
      onColor={(color) => {
        setColor(color);
        if (chosen.size > 0) colorChosen(platform, color);
        else if (tool !== drawing) setTool(drawing);
      }}
      onWidth={setWidth}
      onUndo={() => void useHistoryStore.getState().undo()}
      onRemove={chosen.size > 0 ? () => removeChosen(platform) : undefined}
      onDone={() => setTool(null)}
    />
  );
}

export function InkTools({
  tools,
  tool,
  drawing,
  color,
  width,
  onTool,
  onColor,
  onWidth,
  onUndo,
  onRemove,
  onDone,
}: {
  tools: WritingTool[];
  tool: WritingTool;
  /** What the colours and widths are for. */
  drawing: InkTool;
  color: string;
  width: number;
  onTool: (tool: WritingTool) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onUndo: () => void;
  onRemove?: () => void;
  onDone?: () => void;
}) {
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
      <div className="ds-ink-bar__group">
        {inkStyle.colors.map((c, i) => (
          <button
            key={c}
            type="button"
            className="ds-ink-bar__color"
            aria-label={t.colors[i]}
            aria-pressed={c === color}
            style={{ background: c }}
            onClick={() => onColor(c)}
          />
        ))}
      </div>
      {/* These two go to the next row together. */}
      <div className="ds-ink-bar__group ds-ink-bar__group--last">
        <div className="ds-ink-bar__group">
          {inkStyle.widths[drawing].map((w, i) => (
            <button
              key={w}
              type="button"
              className="ds-ink-bar__width"
              aria-label={t.widths[i]}
              aria-pressed={i === width}
              onClick={() => onWidth(i)}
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
          {onDone && <IconButton icon={<X size={18} />} label={t.done} onClick={onDone} />}
        </div>
      </div>
    </div>
  );
}
