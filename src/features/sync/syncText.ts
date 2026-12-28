import { en } from '@/i18n/en';
import { formatRelative } from '@/lib/relativeDate';
import { SyncError } from '@/sync/api';

export function errorText(code: string | null): string {
  return en.sync.errors[code ?? ''] ?? en.sync.errors.unexpected;
}

/** The Worker's codes, and Rust's `{ code, message }` (its message is the code for `worker`). */
export function errorCode(err: unknown): string {
  if (err instanceof SyncError) return err.code;
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const { code, message } = err as { code: unknown; message?: unknown };
    if (code === 'worker') return String(message);
    return code === 'network_error' ? 'offline' : String(code);
  }
  return 'unexpected';
}

export function whenText(ms: number): string {
  return Date.now() - ms < 60_000 ? en.sync.justNow : formatRelative(new Date(ms).toISOString());
}
