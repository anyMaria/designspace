import type { DbRow, Platform } from '@/platform/types';
import { runMigrations } from '@/db/migrator';

/** What this phone or tablet is, and whether it can hold a library. */

export type DeviceState = 'other_tab' | 'no_storage' | 'new' | 'paired' | 'ready';

const LOCK = 'designspace-library';
/** A page that is being reloaded lets go of the library a moment after the new one starts. */
const LOCK_WAIT = 4_000;

/** Takes the library for this tab, until it closes. */
function takeLibrary(): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request(LOCK, { signal: AbortSignal.timeout(LOCK_WAIT) }, () => {
        resolve(true);
        return new Promise(() => undefined);
      })
      .catch(() => resolve(false));
  });
}

export function isPaired(platform: Platform): Promise<DeviceState> {
  return platform.db
    .select<DbRow>('SELECT device_num, epoch FROM sync_state')
    .then(([row]) => (Number(row.device_num) === 0 ? 'new' : row.epoch ? 'ready' : 'paired'));
}

export async function openDevice(platform: Platform): Promise<DeviceState> {
  const able =
    'serviceWorker' in navigator && 'storage' in navigator && 'getDirectory' in navigator.storage;
  if (!able) return 'no_storage';
  if (!(await takeLibrary())) return 'other_tab';
  await platform.library.open();
  await runMigrations(platform.db);
  return isPaired(platform);
}

/** iPads say they are Macs, but no Mac has a touch screen. */
export function deviceName(): string {
  const { userAgent, maxTouchPoints } = navigator;
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(userAgent)) return isTablet() ? 'Android tablet' : 'Android phone';
  return 'Browser';
}

/** The smallest iPad is 744 points wide; phones stay under 500. */
export function isTablet(): boolean {
  return Math.min(window.screen.width, window.screen.height) >= 700;
}

/** Safari keeps what a website stored only for a while. Not on the Home Screen. */
export function shouldInstallFirst(): boolean {
  const apple = ['iPhone', 'iPad'].includes(deviceName());
  return apple && !window.matchMedia('(display-mode: standalone)').matches;
}
