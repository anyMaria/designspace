import { logger } from '@/lib/logger';

const READY_WAIT = 10_000;
const LOOK_FOR_UPDATE = 60 * 60_000;

/** Pictures and videos come through the service worker, so it has to be there before the first
 * screen. It is on every start but the very first. */
export async function startServiceWorker(): Promise<void> {
  const { serviceWorker } = navigator;
  try {
    const registration = await serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    let looked = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - looked < LOOK_FOR_UPDATE) return;
      looked = Date.now();
      registration.update().catch(() => undefined); // no connection
    });
  } catch (err) {
    // Without a connection a worker that is already there keeps working.
    logger.warn('Registering the service worker failed', err);
  }
  if (serviceWorker.controller) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, READY_WAIT);
    serviceWorker.addEventListener(
      'controllerchange',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}
