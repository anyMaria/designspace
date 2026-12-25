import { DurableObject } from 'cloudflare:workers';
import { cleanUp, handle } from './app';
import { Database, type SqlCall } from './database';
import type { Env } from './env';
import { SCHEMA } from './schema';

/** What wrangler.jsonc gives the Worker. */
interface Bindings extends Omit<Env, 'DB'> {
  STORE: DurableObjectNamespace<LibraryStore>;
}

/** The one place that holds the change log and the lists of devices and files. */
export class LibraryStore extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    ctx.storage.transactionSync(() => {
      for (const sql of SCHEMA) ctx.storage.sql.exec(sql);
    });
  }

  run(calls: SqlCall[]): Record<string, SqlStorageValue>[][] {
    const { storage } = this.ctx;
    return storage.transactionSync(() =>
      calls.map(({ sql, params }) => storage.sql.exec(sql, ...params).toArray()),
    );
  }
}

function withDatabase({ STORE, ...rest }: Bindings): Env {
  const store = STORE.get(STORE.idFromName('library'));
  return { ...rest, DB: new Database((calls) => store.run(calls)) };
}

export default {
  fetch: (request, bindings) => handle(request, withDatabase(bindings)),
  scheduled: (_controller, bindings) => cleanUp(withDatabase(bindings), Date.now()),
} satisfies ExportedHandler<Bindings>;
