import type { DbRow, DbStatement, Platform } from '@/platform/types';
import type { DbAnswer, DbCall } from './dbWorker.protocol';

type Call = DbCall extends infer C ? (C extends DbCall ? Omit<C, 'id'> : never) : never;

/** `Platform['db']` on top of `db.worker.ts`. */
export class WebDb {
  private worker = new Worker(new URL('./db.worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<
    number,
    { resolve: (a: DbAnswer & { ok: true }) => void; reject: (e: Error) => void }
  >();
  private nextId = 0;
  readonly db: Platform['db'];

  constructor() {
    this.worker.onmessage = (event: MessageEvent<DbAnswer>) => {
      const answer = event.data;
      const call = this.waiting.get(answer.id);
      this.waiting.delete(answer.id);
      if (answer.ok) call?.resolve(answer);
      else call?.reject(new Error(answer.error));
    };
    this.worker.onerror = (event) => {
      for (const call of this.waiting.values())
        call.reject(new Error(event.message || 'The library stopped'));
      this.waiting.clear();
    };
    this.db = {
      select: async <T extends DbRow>(sql: string, params: unknown[] = []) =>
        ((await this.call({ op: 'select', sql, params })).rows ?? []) as T[],
      execute: async (sql: string, params: unknown[] = []) => ({
        changes: (await this.call({ op: 'execute', sql, params })).changes ?? 0,
      }),
      batch: async (statements: DbStatement[]) => {
        await this.call({ op: 'batch', statements });
      },
    };
  }

  async open(): Promise<void> {
    await this.call({ op: 'open' });
  }
  async erase(): Promise<void> {
    await this.call({ op: 'erase' });
  }

  private call(call: Call): Promise<DbAnswer & { ok: true }> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...call, id });
    });
  }
}
