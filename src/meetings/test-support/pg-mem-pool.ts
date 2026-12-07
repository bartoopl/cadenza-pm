import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DataType, newDb } from "pg-mem";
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

/**
 * Same base schema as `createTestPool`, plus what the retention-sweep
 * migration (`1796629608673_retention-sweep.sql`) adds, for
 * `retention-sweep.service.test.ts`.
 *
 * That migration widens `audit_log_entry`'s two CHECK constraints via
 * `ALTER TABLE ... DROP CONSTRAINT <default-generated-name>` — correct
 * against real Postgres (which assigns an unnamed inline CHECK exactly that
 * name), but pg-mem names inline CHECK constraints internally instead
 * (verified empirically: e.g. `t_constraint_1`, not
 * `audit_log_entry_event_check`), so `DROP CONSTRAINT` by that name finds
 * nothing to drop and the original, narrower CHECK stays active underneath.
 * Rather than replay that migration's ALTER statements here, the widened
 * CHECK lists are baked into the base schema text before it's loaded — the
 * resulting schema is equivalent to running both migrations against real
 * Postgres, without depending on a constraint-naming behavior pg-mem
 * doesn't implement.
 *
 * Also registers `pg_try_advisory_lock`/`pg_advisory_unlock` (pg-mem
 * implements neither natively), as a single in-process lock scoped to this
 * pool instance — enough to exercise `RetentionSweepService`'s
 * concurrent-run guard (spec Edge Case 5) in tests, while production runs
 * against real Postgres's own session-scoped advisory locks.
 */
export function createRetentionSweepTestPool(): PoolLike & Queryable {
  const db = newDb();
  const baseUpSql = readFileSync(migrationPath, "utf8").split("-- Down Migration")[0] as string;
  const widenedUpSql = baseUpSql
    .replace(
      "CHECK (event IN ('meeting_discarded'))",
      "CHECK (event IN ('meeting_discarded', 'retention_expired'))",
    )
    .replace(
      "CHECK (reason_code IN ('owner_reported_objection'))",
      "CHECK (reason_code IN ('owner_reported_objection', 'retention_window_expired'))",
    );
  db.public.query(widenedUpSql);

  let advisoryLockHeld = false;
  db.public.registerFunction({
    name: "pg_try_advisory_lock",
    args: [DataType.bigint],
    returns: DataType.bool,
    impure: true,
    implementation: () => {
      if (advisoryLockHeld) return false;
      advisoryLockHeld = true;
      return true;
    },
  });
  db.public.registerFunction({
    name: "pg_advisory_unlock",
    args: [DataType.bigint],
    returns: DataType.bool,
    impure: true,
    implementation: () => {
      advisoryLockHeld = false;
      return true;
    },
  });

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
