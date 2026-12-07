import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DataType, newDb } from "pg-mem";
import type { PoolLike, Queryable, TransactionClient } from "../../db.js";

const migrationPath = fileURLToPath(
  new URL("../../../migrations/1796595314322_meeting-capture-consent.sql", import.meta.url),
);

const workspaceMemberProjectMigrationPath = fileURLToPath(
  new URL(
    "../../../migrations/1796639653596_workspace-member-project-foundation.sql",
    import.meta.url,
  ),
);

const extractionApprovalQueueMigrationPath = fileURLToPath(
  new URL("../../../migrations/1796657163640_extraction-approval-queue.sql", import.meta.url),
);

const meetingProjectIdFkStatement =
  "ALTER TABLE meeting ADD CONSTRAINT meeting_project_id_fk FOREIGN KEY (project_id) REFERENCES project (id);";

/**
 * The workspace-member-project-foundation migration's up SQL, minus its
 * `ALTER TABLE meeting ADD CONSTRAINT meeting_project_id_fk ...` statement.
 *
 * Every existing test (consent/meeting/transcript-upload) inserts a
 * synthetic `project_id` (e.g. `randomUUID()`) that isn't backed by a real
 * `project` row — there is no Project CRUD yet, only the
 * `src/meetings/playbook-lookup.ts` stand-in, so nothing in this codebase
 * can create one. Unlike Postgres, pg-mem enforces foreign keys on insert
 * (verified empirically), so replaying that ALTER here would break every
 * one of those tests. The real migration still adds the FK for production;
 * this just keeps the hermetic test harness usable until a real Project
 * table has rows to reference.
 */
function readWorkspaceMemberProjectUpSqlWithoutMeetingFk(): string {
  const upSql = readFileSync(workspaceMemberProjectMigrationPath, "utf8").split(
    "-- Down Migration",
  )[0] as string;
  return upSql.replace(meetingProjectIdFkStatement, "");
}

/**
 * An in-memory, real-SQL Postgres engine (pg-mem) seeded with this feature's
 * actual migration DDL — no live database or Docker required, so
 * `npm test` stays hermetic. Loading the schema from the migration file
 * itself (rather than a hand-duplicated copy) keeps tests honest about what
 * production actually runs.
 *
 * Also includes the `workspace`/`member`/`project` tables from
 * `1796639653596_workspace-member-project-foundation.sql`, minus that
 * migration's `meeting.project_id` foreign key — see
 * `readWorkspaceMemberProjectUpSqlWithoutMeetingFk`'s own comment for why.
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
  db.public.query(readWorkspaceMemberProjectUpSqlWithoutMeetingFk());

  const { Pool } = db.adapters.createPg();
  const pool = new Pool() as unknown as PoolLike & Queryable;
  return pool;
}

/**
 * Same base schema as `createTestPool`, plus the Extraction & Approval
 * Queue migration (`1796657163640_extraction-approval-queue.sql`), for
 * `extraction.service.test.ts` and `speaker-resolution.service.test.ts`.
 */
export function createExtractionTestPool(): PoolLike & Queryable {
  const db = newDb();
  const upSql = readFileSync(migrationPath, "utf8").split("-- Down Migration")[0] as string;
  db.public.query(upSql);
  db.public.query(readWorkspaceMemberProjectUpSqlWithoutMeetingFk());
  const extractionUpSql = readFileSync(extractionApprovalQueueMigrationPath, "utf8").split(
    "-- Down Migration",
  )[0] as string;
  db.public.query(extractionUpSql);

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
 *
 * Also loads the Extraction & Approval Queue migration, so a test can
 * exercise the sanctioned Evidence-staleness exception (that spec's Data
 * Model / retention-sweep spec Edge Case 6) now that `extracted_item`
 * actually exists — see the matching comment this migration added to
 * `retention-sweep.service.ts`.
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
  db.public.query(readWorkspaceMemberProjectUpSqlWithoutMeetingFk());
  const extractionUpSql = readFileSync(extractionApprovalQueueMigrationPath, "utf8").split(
    "-- Down Migration",
  )[0] as string;
  db.public.query(extractionUpSql);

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
