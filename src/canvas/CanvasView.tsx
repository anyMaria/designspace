import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraState } from './Camera';
import { Engine } from './Engine';
import { DotGrid } from './DotGrid';
import { generateBenchRects } from '@/platform/seed/bench';
import type { Tool, WheelMode } from './input';
import { useSettingsStore } from '@/state/settingsStore';

export interface CanvasViewProps {
  tool: Tool;
  wheelMode: WheelMode;
  /** `?bench=N` from the URL — spike S1 (§4.13). Renders N flat rects instead of real items. */
  benchCount?: number | null;
  onEngineReady?: (engine: Engine) => void;
}

/** The graphics card gets a moment to give the map back by itself. */
const LOST_FOR_MS = 1500;

/** The map. An iPad that needs its memory, or a graphics driver that restarts, takes the drawing
 * away; if it doesn't come back by itself, the map is drawn anew, where it was. */
export function CanvasView(props: CanvasViewProps) {
  const [life, setLife] = useState(0);
  const camera = useRef<CameraState | null>(null);
  return (
    <Canvas
      key={life}
      {...props}
      startAt={camera}
      onLost={(engine) => {
        camera.current = engine.camera.state;
        setLife((n) => n + 1);
      }}
    />
  );
}

/** Mounts the canvas engine once and never re-renders it from React — §4.6. */
function Canvas({
  tool,
  wheelMode,
  benchCount,
  onEngineReady,
  startAt,
  onLost,
}: CanvasViewProps & {
  startAt: RefObject<CameraState | null>;
  onLost: (engine: Engine) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const toolRef = useRef(tool);
  const wheelModeRef = useRef(wheelMode);
  const lostRef = useRef(onLost);
  const [engine, setEngine] = useState<Engine | null>(null);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);
  useEffect(() => {
    wheelModeRef.current = wheelMode;
  }, [wheelMode]);

  useEffect(() => {
    lostRef.current = onLost;
  }, [onLost]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const eng = new Engine();
    engineRef.current = eng;
    let cancelled = false;

    // Pixi rasterises text once; if the UI font isn't loaded yet it would keep the fallback.
    const fontsReady = Promise.all(
      ['500', '600', '700'].map((w) => document.fonts.load(`${w} 16px Urbanist`)),
    ).catch(() => undefined);

    void fontsReady
      .then(() =>
        cancelled
          ? undefined
          : eng.mount(container, {
              getTool: () => toolRef.current,
              getWheelMode: () => wheelModeRef.current,
              getSnapping: () => useSettingsStore.getState().snapping,
            }),
      )
      .then(() => {
        if (cancelled) return;
        if (startAt.current) {
          const { x, y, zoom } = startAt.current;
          const { w, h } = eng.viewportSize();
          eng.camera.setZoomAroundCenter(zoom, w, h);
          eng.camera.setPosition(x, y);
        }
        setEngine(eng);
        onEngineReady?.(eng);
      });

    // Lost while the app is in the background: looked at when it is on the screen again.
    let lost = false;
    let timer: number | undefined;
    const startAnew = (): void => {
      window.clearTimeout(timer);
      if (!lost || document.hidden || cancelled) return;
      timer = window.setTimeout(() => {
        if (lost && !document.hidden) lostRef.current(eng);
      }, LOST_FOR_MS);
    };
    const onContextLost = (): void => {
      lost = true;
      startAnew();
    };
    const onContextRestored = (): void => {
      lost = false;
    };
    // These events don't bubble, but they can be caught on their way in.
    container.addEventListener('webglcontextlost', onContextLost, true);
    container.addEventListener('webglcontextrestored', onContextRestored, true);
    document.addEventListener('visibilitychange', startAnew);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      container.removeEventListener('webglcontextlost', onContextLost, true);
      container.removeEventListener('webglcontextrestored', onContextRestored, true);
      document.removeEventListener('visibilitychange', startAnew);
      eng.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount once; tool/wheelMode read via refs
  }, []);

  useEffect(() => {
    if (!engine) return;
    if (benchCount && benchCount > 0) {
      engine.setBenchRects(generateBenchRects(benchCount));
    } else {
      engine.clearScene();
    }
  }, [engine, benchCount]);

  return (
    // `zIndex: 0` gives this its own stacking context, so the Pixi canvas's z-index (set above
    // the DotGrid inside Engine.mount) stays scoped here instead of competing with the Shell's
    // UI overlays, which sit in a later sibling and must always hit-test above the canvas.
    <div
      ref={containerRef}
      style={{ position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden', touchAction: 'none' }}
    >
      {engine && <DotGrid engine={engine} />}
    </div>
  );
}
