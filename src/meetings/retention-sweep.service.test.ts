import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { RetentionSweepService } from "./retention-sweep.service.js";
import { createRetentionSweepTestPool } from "./test-support/pg-mem-pool.js";

async function seedMeetingWithTranscript(
  pool: Queryable,
  createdAt: Date,
  options: { withSegment?: boolean } = {},
): Promise<{ meetingId: string; transcriptId: string }> {
  const meetingId = randomUUID();
  await pool.query(
    `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status)
     VALUES ($1, $2, now(), now(), 'completed')`,
    [meetingId, `evt-${meetingId}`],
  );

  const transcriptId = randomUUID();
  await pool.query(
    `INSERT INTO transcript (id, meeting_id, provider, status, created_at)
     VALUES ($1, $2, 'vexa', 'ready', $3)`,
    [transcriptId, meetingId, createdAt],
  );

  if (options.withSegment) {
    await pool.query(
      `INSERT INTO segment (id, transcript_id, start_offset_ms, end_offset_ms, text, source)
       VALUES ($1, $2, 0, 1000, 'This is sensitive verbatim meeting content', 'bot')`,
      [randomUUID(), transcriptId],
    );
  }

  return { meetingId, transcriptId };
}

const NOW = new Date("2026-06-01T00:00:00Z");
const RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAST_WINDOW = new Date(NOW.getTime() - (RETENTION_DAYS + 10) * DAY_MS);
const WITHIN_WINDOW = new Date(NOW.getTime() - (RETENTION_DAYS - 10) * DAY_MS);

describe("RetentionSweepService.run", () => {
  let pool: PoolLike & Queryable;

  beforeEach(() => {
    pool = createRetentionSweepTestPool();
  });

  it("deletes a Transcript past the retention window and leaves one within it untouched", async () => {
    const past = await seedMeetingWithTranscript(pool, PAST_WINDOW);
    const withinWindow = await seedMeetingWithTranscript(pool, WITHIN_WINDOW);

    const service = new RetentionSweepService(pool, RETENTION_DAYS);
    const result = await service.run(NOW);

    expect(result).toEqual({ ran: true, deletedTranscriptCount: 1 });

    const pastTranscript = await pool.query("SELECT * FROM transcript WHERE id = $1", [
      past.transcriptId,
    ]);
    expect(pastTranscript.rows).toHaveLength(0);

    const keptTranscript = await pool.query("SELECT * FROM transcript WHERE id = $1", [
      withinWindow.transcriptId,
    ]);
    expect(keptTranscript.rows).toHaveLength(1);
  });

  it("no-ops entirely when RETENTION_DAYS_TRANSCRIPTS is unset (fail-safe)", async () => {
    const { transcriptId } = await seedMeetingWithTranscript(pool, PAST_WINDOW);

    const service = new RetentionSweepService(pool, undefined);
    const result = await service.run(NOW);

    expect(result).toEqual({ ran: false, deletedTranscriptCount: 0 });

    const transcripts = await pool.query("SELECT * FROM transcript WHERE id = $1", [transcriptId]);
    expect(transcripts.rows).toHaveLength(1);
  });

  it("leaves zero Transcript/Segment rows and exactly one metadata-only AuditLogEntry for a swept Transcript", async () => {
    const { meetingId, transcriptId } = await seedMeetingWithTranscript(pool, PAST_WINDOW, {
      withSegment: true,
    });

    const service = new RetentionSweepService(pool, RETENTION_DAYS);
    await service.run(NOW);

    const transcripts = await pool.query("SELECT * FROM transcript WHERE id = $1", [transcriptId]);
    expect(transcripts.rows).toHaveLength(0);

    const segments = await pool.query("SELECT * FROM segment WHERE transcript_id = $1", [
      transcriptId,
    ]);
    expect(segments.rows).toHaveLength(0);

    const auditEntries = await pool.query<Record<string, unknown>>(
      "SELECT * FROM audit_log_entry WHERE meeting_id = $1",
      [meetingId],
    );
    expect(auditEntries.rows).toHaveLength(1);
    const auditRow = auditEntries.rows[0] as Record<string, unknown>;
    expect(auditRow["event"]).toBe("retention_expired");
    expect(auditRow["reason_code"]).toBe("retention_window_expired");

    const serializedAuditRow = JSON.stringify(auditRow);
    expect(serializedAuditRow).not.toContain("sensitive verbatim meeting content");
  });

  it("is a clean no-op on a second consecutive call — no duplicate deletes or audit rows", async () => {
    const { meetingId } = await seedMeetingWithTranscript(pool, PAST_WINDOW);
    const service = new RetentionSweepService(pool, RETENTION_DAYS);

    const first = await service.run(NOW);
    expect(first).toEqual({ ran: true, deletedTranscriptCount: 1 });

    const second = await service.run(NOW);
    expect(second).toEqual({ ran: true, deletedTranscriptCount: 0 });

    const auditEntries = await pool.query("SELECT * FROM audit_log_entry WHERE meeting_id = $1", [
      meetingId,
    ]);
    expect(auditEntries.rows).toHaveLength(1);
  });

  // The sanctioned Evidence-staleness exception (App Spec X4 exception;
  // .ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md Edge Case 6 /
  // Implementation step 6 — unexercisable until Extraction & Approval Queue
  // added the `extracted_item`/`extracted_item_evidence` tables this test
  // now has available via `createRetentionSweepTestPool`).
  it("sweeps a Segment cited by a surviving ExtractedItem — the item survives, its Evidence reference goes dangling", async () => {
    const { meetingId, transcriptId } = await seedMeetingWithTranscript(pool, PAST_WINDOW, {
      withSegment: true,
    });
    const segmentRows = await pool.query<{ id: string }>("SELECT id FROM segment WHERE transcript_id = $1", [
      transcriptId,
    ]);
    const segmentId = segmentRows.rows[0]?.id as string;

    const workspaceId = randomUUID();
    await pool.query("INSERT INTO workspace (id, name, singleton) VALUES ($1, 'Test Workspace', true)", [
      workspaceId,
    ]);
    const runId = randomUUID();
    await pool.query(
      `INSERT INTO extraction_run (id, meeting_id, llm_provider, llm_model, status)
       VALUES ($1, $2, 'fake', 'fake-v1', 'completed')`,
      [runId, meetingId],
    );
    const itemId = randomUUID();
    const projectId = randomUUID();
    await pool.query(
      `INSERT INTO extracted_item (id, extraction_run_id, project_id, kind, summary_text, llm_original_summary_text)
       VALUES ($1, $2, $3, 'decision', 'We decided X', 'We decided X')`,
      [itemId, runId, projectId],
    );
    await pool.query("INSERT INTO extracted_item_evidence (extracted_item_id, segment_id) VALUES ($1, $2)", [
      itemId,
      segmentId,
    ]);

    const service = new RetentionSweepService(pool, RETENTION_DAYS);
    const result = await service.run(NOW);

    expect(result).toEqual({ ran: true, deletedTranscriptCount: 1 });

    const segments = await pool.query("SELECT * FROM segment WHERE id = $1", [segmentId]);
    expect(segments.rows).toHaveLength(0);

    // "The ExtractedItem itself is untouched" — it survives the sweep.
    const items = await pool.query("SELECT * FROM extracted_item WHERE id = $1", [itemId]);
    expect(items.rows).toHaveLength(1);

    // "only its evidence_segment_ids reference now points at nothing" — the
    // now-meaningless junction row is gone (CASCADE), not left dangling at
    // the DB layer, which is what lets the sweep complete without a FK
    // violation in the first place.
    const evidence = await pool.query("SELECT * FROM extracted_item_evidence WHERE extracted_item_id = $1", [
      itemId,
    ]);
    expect(evidence.rows).toHaveLength(0);
  });

  it("prevents a second concurrent run from double-processing (advisory lock)", async () => {
    const { meetingId } = await seedMeetingWithTranscript(pool, PAST_WINDOW);
    const serviceA = new RetentionSweepService(pool, RETENTION_DAYS);
    const serviceB = new RetentionSweepService(pool, RETENTION_DAYS);

    const [resultA, resultB] = await Promise.all([serviceA.run(NOW), serviceB.run(NOW)]);
    const results = [resultA, resultB];

    expect(results.filter((r) => r.ran)).toHaveLength(1);
    expect(results.reduce((sum, r) => sum + r.deletedTranscriptCount, 0)).toBe(1);

    const auditEntries = await pool.query("SELECT * FROM audit_log_entry WHERE meeting_id = $1", [
      meetingId,
    ]);
    expect(auditEntries.rows).toHaveLength(1);
  });
});
