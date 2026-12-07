import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { newDb } from "pg-mem";
import type { PoolLike, Queryable, TransactionClient } from "../../db.js";

const migrationPath = fileURLToPath(
  new URL("../../../migrations/1796595314322_meeting-capture-consent.sql", import.meta.url),
);

/**
 * An in-memory, real-SQL Postgres engine (pg-mem) seeded with this feature's
 * actual migration DDL — no live database or Docker required, so
 * `npm test` stays hermetic. Loading the schema from the migration file
 * itself (rather than a hand-duplicated copy) keeps tests honest about what
 * production actually runs.
 *
 * Known limitation: pg-mem's BEGIN/ROLLBACK does not reliably undo prior
 * statements (verified empirically — see PR description). Use this pool for
 * happy-path integration coverage; test the transaction-wrapping logic's
 * rollback behavior itself (ConsentService's atomicity-on-failure guarantee)
 * against a hand-rolled fake client instead, as `consent.service.test.ts`
 * does.
 */
export function createTestPool(): PoolLike & Queryable {
  const db = newDb();
  const upSql = readFileSync(migrationPath, "utf8").split("-- Down Migration")[0] as string;
  db.public.query(upSql);

  const { Pool } = db.adapters.createPg();
  const pool = new Pool() as unknown as PoolLike & Queryable;
  return pool;
}

/** A hand-rolled client for testing transaction-wrapping logic without a real/in-memory DB. */
export class RecordingFakeClient implements TransactionClient {
  public readonly statements: Array<{ text: string; params: unknown[] }> = [];
  public released = false;

  constructor(private readonly failOnStatementIndex?: number) {}

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<{ rows: Row[] }> {
    const index = this.statements.length;
    this.statements.push({ text, params });
    if (this.failOnStatementIndex !== undefined && index === this.failOnStatementIndex) {
      throw new Error(`Simulated failure on statement ${index}: ${text}`);
    }
    return { rows: [] };
  }

  release(): void {
    this.released = true;
  }
}
