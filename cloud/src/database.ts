/** The Worker's database: SQLite inside one Durable Object (`LibraryStore` in index.ts). It needs no
 * id and no extra permission at the first deploy, unlike D1. Statements read the way D1's do, and
 * every call is one transaction. */

export type SqlValue = string | number | null;

export interface SqlCall {
  sql: string;
  params: SqlValue[];
}

/** Runs the statements in one transaction; the rows of each. */
export type RunSql = (calls: SqlCall[]) => Promise<unknown[][]>;

export class Statement implements SqlCall {
  readonly sql: string;
  readonly params: SqlValue[];
  private readonly runSql: RunSql;

  constructor(runSql: RunSql, sql: string, params: SqlValue[] = []) {
    this.runSql = runSql;
    this.sql = sql;
    this.params = params;
  }

  bind(...params: SqlValue[]): Statement {
    return new Statement(this.runSql, this.sql, params);
  }

  /** The caller names the columns it selected. */
  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    const [rows] = await this.runSql([{ sql: this.sql, params: this.params }]);
    return { results: rows as T[] };
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    return (await this.all<T>()).results[0] ?? null;
  }

  async run(): Promise<void> {
    await this.all();
  }
}

export class Database {
  private readonly runSql: RunSql;

  constructor(runSql: RunSql) {
    this.runSql = runSql;
  }

  prepare(sql: string): Statement {
    return new Statement(this.runSql, sql);
  }

  /** All of them or none. */
  async batch<T = unknown>(statements: Statement[]): Promise<{ results: T[] }[]> {
    const all = await this.runSql(statements.map(({ sql, params }) => ({ sql, params })));
    return all.map((rows) => ({ results: rows as T[] }));
  }
}
