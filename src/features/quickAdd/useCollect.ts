import { useEffect, useRef } from 'react';
import type { Platform } from '@/platform/types';
import { logger } from '@/lib/logger';

const LOOK_EVERY_MS = 500;

/** While `on`, calls `onCopy` each time something new is copied, in any program. What was already
 * on the clipboard is not new. */
export function useCollect(platform: Platform, on: boolean, onCopy: () => Promise<void>): void {
  const latest = useRef(onCopy);
  useEffect(() => {
    latest.current = onCopy;
  });

  useEffect(() => {
    if (!on) return;
    // Windows counts copies; elsewhere (the browser build) the text itself has to be compared.
    const look = (): Promise<unknown> =>
      platform.clipboard.changeCount?.() ?? platform.clipboard.readText();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function run(): Promise<void> {
      let seen = await look();
      while (!stopped) {
        await new Promise((done) => (timer = setTimeout(done, LOOK_EVERY_MS)));
        if (stopped) return;
        const now = await look();
        if (now === seen) continue;
        seen = now;
        await latest.current().catch((err: unknown) => logger.warn('Collecting failed', err));
      }
    }
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [platform, on]);
}
