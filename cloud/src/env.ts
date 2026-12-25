import type { Database } from './database';

export interface Env {
  DB: Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** The long key the Windows app makes up; the owner pastes it into Cloudflare as a secret. */
  SETUP_KEY?: string;
}

export type DeviceKind = 'pc' | 'phone' | 'tablet' | 'shortcut';

export interface Device {
  id: string;
  num: number;
  name: string;
  kind: DeviceKind;
  last_seen_at: number;
  cursor: number;
}

/** Bytes. R2's free storage is 10 GB; the app warns at 8 and 9 and stops taking files before 10. */
export const STORAGE = {
  free: 10e9,
  warn: 8e9,
  warnHigh: 9e9,
  stop: 9.8e9,
} as const;

/** R2 multipart: every part but the last has the same size, at least 5 MiB. */
export const PART_SIZE = 8 * 1024 * 1024;
/** One change-log entry must stay under the 2 MB a database row may have. */
export const MAX_PUSH_BYTES = 1_500_000;
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const PAIR_CODE_TTL = 10 * MINUTE;
export const MAX_PAIR_FAILURES = 20;
export const REQUESTED_ORIGINAL_TTL = DAY;
export const LOG_KEEP = 30 * DAY;
export const STALE_UPLOAD = 2 * DAY;
export const CLAIM_TTL = 15 * MINUTE;
