import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Kbd } from './Kbd';
import { useKeepOnScreen } from './keepOnScreen';

export interface TooltipProps {
  label: string;
  children: ReactNode;
  delayMs?: number;
  /** Above (default) or below the child. It goes to the other side when there is no room. */
  placement?: 'top' | 'bottom';
  /** Shown as a key cap after the label, e.g. `Ctrl+K`. */
  shortcut?: string;
}

/** Room for one line and its distance from the child. */
const ROOM_PX = 40;

/** Wraps a single focusable child and shows a small label after a hover/focus delay (500ms). The
 * label is on top of everything, so no panel or screen edge cuts it off. */
export function Tooltip({
  label,
  children,
  delayMs = 500,
  placement = 'top',
  shortcut,
}: TooltipProps) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const child = useRef<HTMLSpanElement>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  function show() {
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setAnchor(child.current?.getBoundingClientRect() ?? null),
      delayMs,
    );
  }
  function hide() {
    clearTimeout(timer.current);
    setAnchor(null);
  }

  return (
    <span
      ref={child}
      style={{ position: 'relative', display: 'inline-flex' }}
      // A finger doesn't hover: its label would stay after the tap.
      onPointerEnter={(e: PointerEvent) => e.pointerType !== 'touch' && show()}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e: FocusEvent) => e.target.matches(':focus-visible') && show()}
      onBlur={hide}
    >
      {children}
      {anchor &&
        createPortal(
          <Label anchor={anchor} placement={placement}>
            {label}
            {shortcut && <Kbd>{shortcut}</Kbd>}
          </Label>,
          document.body,
        )}
    </span>
  );
}

function Label({
  anchor,
  placement,
  children,
}: {
  anchor: DOMRect;
  placement: 'top' | 'bottom';
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useKeepOnScreen(ref);
  const above = placement === 'top' ? anchor.top >= ROOM_PX : false;
  const fits = window.innerHeight - anchor.bottom >= ROOM_PX;
  const isAbove = above || (placement === 'bottom' && !fits);
  return (
    <span
      ref={ref}
      role="tooltip"
      className="ds-tooltip"
      style={{
        left: anchor.left + anchor.width / 2,
        top: isAbove ? anchor.top - 6 : anchor.bottom + 6,
        transform: isAbove ? 'translate(-50%, -100%)' : 'translateX(-50%)',
      }}
    >
      {children}
    </span>
  );
}
