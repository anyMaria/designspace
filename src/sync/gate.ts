import type { Platform } from '@/platform/types';

type Db = Platform['db'];

/** Merging reads the database, decides, and then writes. Nothing else may write in between, so
 * while a merge runs, ordinary writes wait for it. Reads are never held up. */
export class WriteGate {
  readonly db: Db;
  /** The same, for sync's own bookkeeping: nobody is told that something was written. */
  readonly quiet: Db;
  private raw: Db;
  private tail: Promise<unknown> = Promise.resolve();
  private holding = false;
  private listeners = new Set<() => void>();
  private pending = new Set<Promise<unknown>>();
  private running = new Set<Promise<unknown>>();
  private writes = 0;

  constructor(raw: Db) {
    this.raw = raw;
    const gated = (tell: boolean): Db => ({
      select: (sql, params) => raw.select(sql, params),
      execute: (sql, params) => this.write(() => raw.execute(sql, params), tell),
      batch: (statements) => this.write(() => raw.batch(statements), tell),
    });
    this.db = gated(true);
    this.quiet = gated(false);
  }

  private write<T>(run: () => Promise<T>, tell: boolean): Promise<T> {
    const work = (async () => {
      while (this.holding) await this.tail;
      const running = run();
      const done: Promise<unknown> = running
        .catch(() => undefined)
        .finally(() => this.running.delete(done));
      this.running.add(done);
      return running;
    })();
    this.writes++;
    const settled: Promise<unknown> = work
      .then(() => tell && this.listeners.forEach((listener) => listener()))
      .catch(() => undefined)
      .finally(() => this.pending.delete(settled));
    this.pending.add(settled);
    return work;
  }

  /** Reads something that is about to replace what is on screen. The screen is often ahead of the
   * database (a drag shows at once and is saved after), so this reads again until nothing was
   * being saved meanwhile. */
  async steady<T>(read: (db: Db) => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      while (this.pending.size > 0) await Promise.all(this.pending);
      const before = this.writes;
      const result = await read(this.raw);
      if ((before === this.writes && this.pending.size === 0) || tries >= 10) return result;
    }
  }

  /** Runs `work` alone, with the database that skips the gate. */
  exclusive<T>(work: (db: Db) => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      this.holding = true;
      await Promise.all(this.running);
      try {
        return await work(this.raw);
      } finally {
        this.holding = false;
      }
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Called after every ordinary write: something may need sending. */
  onWrite(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

const gates = new WeakMap<Platform, WriteGate>();

/** Puts the gate in front of a platform's database. Once, when the platform is made. */
export function installGate(platform: Platform): Platform {
  const gate = new WriteGate(platform.db);
  (platform as { db: Db }).db = gate.db;
  gates.set(platform, gate);
  return platform;
}

export function gateOf(platform: Platform): WriteGate {
  const gate = gates.get(platform);
  if (!gate) throw new Error('This platform has no write gate');
  return gate;
}
