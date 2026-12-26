import { useEffect, useRef, useState } from 'react';
import { attachTouchInput } from '@/canvas/touchInput';

const MOST = 8;
const DOUBLE_TAP_ZOOM = 2.5;
const SWIPE = 70;

/** The picture in Focus view. With fingers: two zoom, a double tap zooms in and out, one moves the
 * picture when it is zoomed and goes to the next or previous one when it isn't. With a mouse it is
 * a plain picture. */
export function ZoomableImage({
  src,
  preview,
  alt,
  onPrevious,
  onNext,
}: {
  src: string;
  /** Shown when the picture itself can't be reached (a phone without internet). */
  preview: string;
  alt: string;
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  const [missing, setMissing] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  const swipe = useRef({ onPrevious, onNext });
  useEffect(() => {
    swipe.current = { onPrevious, onNext };
  }, [onPrevious, onNext]);

  useEffect(() => {
    const image = ref.current;
    if (!image) return;
    const view = { x: 0, y: 0, scale: 1 };
    const show = (): void => {
      image.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    };
    const reset = (): void => {
      Object.assign(view, { x: 0, y: 0, scale: 1 });
      show();
    };
    const zoomBy = (factor: number, clientX: number, clientY: number): void => {
      const scale = Math.min(MOST, Math.max(1, view.scale * factor));
      const box = image.getBoundingClientRect();
      // What is between the fingers stays there.
      const dx = clientX - (box.left + box.width / 2);
      const dy = clientY - (box.top + box.height / 2);
      const change = scale / view.scale;
      view.x -= dx * (change - 1);
      view.y -= dy * (change - 1);
      view.scale = scale;
      if (scale === 1) reset();
      else show();
    };
    const detach = attachTouchInput(image, {
      grabs: () => false,
      panBy: (dx, dy) => {
        view.x += dx;
        if (view.scale > 1) view.y += dy;
        show();
      },
      zoomBy,
      onPanEnd: () => {
        if (view.scale > 1) return;
        const moved = view.x;
        reset();
        if (moved > SWIPE) swipe.current.onPrevious?.();
        else if (moved < -SWIPE) swipe.current.onNext?.();
      },
    });
    const onDouble = (e: MouseEvent): void => {
      if (e.isTrusted) return; // a mouse
      if (view.scale > 1) reset();
      else zoomBy(DOUBLE_TAP_ZOOM, e.clientX, e.clientY);
    };
    image.addEventListener('dblclick', onDouble);
    return () => {
      detach();
      image.removeEventListener('dblclick', onDouble);
    };
  }, []);

  return (
    <img
      ref={ref}
      className="ds-focus__media"
      src={missing ? preview : src}
      onError={() => setMissing(true)}
      alt={alt}
      draggable={false}
      style={{ touchAction: 'none' }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
