import type { DbRow, DbStatement } from '@/platform/types';

export type DbCall =
  | { id: number; op: 'open' }
  | { id: number; op: 'select'; sql: string; params: unknown[] }
  | { id: number; op: 'execute'; sql: string; params: unknown[] }
  | { id: number; op: 'batch'; statements: DbStatement[] }
  | { id: number; op: 'erase' };

export type DbAnswer =
  | { id: number; ok: true; rows?: DbRow[]; changes?: number }
  | { id: number; ok: false; error: string };
