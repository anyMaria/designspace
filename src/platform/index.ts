import { installGate } from '@/sync/gate';
import type { Platform } from './types';

/** Picked once at startup — see §4.5. Everything else imports `platform` from here, never the
 * concrete Tauri/Browser classes, so features stay platform-agnostic. */
let instance: Promise<Platform> | null = null;

/** Always the same one, also when it is asked for twice before it is there. */
export function getPlatform(): Promise<Platform> {
  return (instance ??= makePlatform());
}

async function makePlatform(): Promise<Platform> {
  let platform: Platform;
  if (import.meta.env.VITE_TARGET === 'web') {
    const { WebPlatform } = await import('./web/WebPlatform');
    platform = new WebPlatform();
  } else if ('__TAURI_INTERNALS__' in window) {
    const { TauriPlatform } = await import('./tauri/TauriPlatform');
    platform = new TauriPlatform();
  } else {
    const { BrowserPlatform } = await import('./browser/BrowserPlatform');
    platform = new BrowserPlatform();
  }
  return installGate(platform);
}

export * from './types';
