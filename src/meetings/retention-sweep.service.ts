import { withTransaction, type PoolLike, type TransactionClient } from "../db.js";
import { TranscriptDeletionService } from "./transcript-deletion.service.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Fixed, arbitrary advisory-lock key for the whole-sweep concurrency guard
 * (spec Edge Case 5) — there is only ever one sweep, so one fixed key is
 * enough; it does not need to vary per Workspace until a real Workspace
 * table exists (see the scope-reduction note in RetentionSweepService below).
 */
const ADVISORY_LOCK_KEY = 849_201_773;

export interface RetentionSweepResult {
  /** False when the sweep didn't run at all: retention is unconfigured, or another run already holds the lock. */
  ran: boolean;
  deletedTranscriptCount: number;
}

/**
 * F1c — Transcript & Recording Retention Sweep
 * (.ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md).
 *
 * Scope reduction: the spec queries "across all Workspaces" by each
 * Workspace's own `retention_days_transcripts`. There is no Workspace table
 * yet (single-tenant MVP — same precedent as `calendar_connection`'s
 * singleton row), so `retentionDays` is one global value
 * (`config.retentionDaysTranscripts`, from `RETENTION_DAYS_TRANSCRIPTS`) to
 * replace with a per-Workspace lookup once that table lands. `undefined`
 * means unconfigured and the sweep never runs (fail-safe, spec Edge Case 4)
 * — it is never defaulted to a number.
 *
 * Likewise, the spec's Edge Case 6 (a surviving `ExtractedItem` citing a
 * deleted Segment as Evidence) has nothing to exercise yet: `ExtractedItem`
 * belongs to the not-yet-built Extraction & Approval Queue spec. This
 * sweep's cascade only ever touches Transcript/Segment/AuditLogEntry
 * (via `TranscriptDeletionService`, shared with `ConsentService`), so it
 * already satisfies Edge Case 6 by construction — it has no way to touch an
 * `ExtractedItem` row — but there is no real row to assert against until
 * that spec ships.
 */
export class RetentionSweepService {
  private readonly deletionService = new TranscriptDeletionService();

  constructor(
    private readonly db: PoolLike,
    private readonly retentionDays: number | undefined,
  ) {}

  /**
   * `asOf` is an explicit parameter (per the spec's API Contract) rather
   * than always "now" so idempotency tests can run deterministically.
   *
   * Each selected Transcript is deleted inside its OWN `withTransaction`
   * call, not one transaction for the whole batch. This gives crash-safe
   * idempotency (Edge Cases 1-2) for free: an interrupted cascade never
   * commits, so it never leaves a Transcript half-deleted, and the
   * cutoff-based SELECT below is re-run fresh on every call — an
   * already-deleted Transcript is simply gone and is never selected again,
   * and a Transcript whose cascade didn't commit is still fully intact and
   * gets selected and redone from scratch. No separate "in progress"
   * bookkeeping per Transcript is needed; the DB transaction boundary is the
   * only bookkeeping that matters here.
   */
  async run(asOf: Date): Promise<RetentionSweepResult> {
    const retentionDays = this.retentionDays;
    if (retentionDays === undefined) {
      return { ran: false, deletedTranscriptCount: 0 };
    }

    const lockClient = await this.db.connect();
    try {
      const acquired = await this.tryAcquireLock(lockClient);
      if (!acquired) {
        // Edge Case 5: a second overlapping run is a no-op, not a double-process.
        return { ran: false, deletedTranscriptCount: 0 };
      }

      try {
        return await this.sweep(lockClient, retentionDays, asOf);
      } finally {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_KEY]);
      }
    } finally {
      lockClient.release();
    }
  }

  private async tryAcquireLock(client: TransactionClient): Promise<boolean> {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS locked",
      [ADVISORY_LOCK_KEY],
    );
    return rows[0]?.locked === true;
  }

  private async sweep(
    client: TransactionClient,
    retentionDays: number,
    asOf: Date,
  ): Promise<RetentionSweepResult> {
    const cutoff = new Date(asOf.getTime() - retentionDays * MS_PER_DAY);
    const { rows: candidates } = await client.query<{ meeting_id: string }>(
      "SELECT meeting_id FROM transcript WHERE created_at < $1",
      [cutoff],
    );

    let deletedTranscriptCount = 0;
    for (const candidate of candidates) {
      await withTransaction(this.db, async (txClient) => {
        await this.deletionService.deleteForMeeting(txClient, {
          meetingId: candidate.meeting_id,
          event: "retention_expired",
          reasonCode: "retention_window_expired",
          occurredAt: asOf,
        });
      });
      deletedTranscriptCount += 1;
    }

    return { ran: true, deletedTranscriptCount };
  }
}
