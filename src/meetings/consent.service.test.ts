import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { ConsentService } from "./consent.service.js";
import { FakeMeetingBotAdapter } from "./meeting-bot-adapter.fake.js";
import { DiscardNotAllowedError } from "./meeting.service.js";
import { RecordingFakeClient, createTestPool } from "./test-support/pg-mem-pool.js";

async function seedInFlightMeeting(pool: Queryable): Promise<string> {
  const meetingId = randomUUID();
  await pool.query(
    `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status, assignment_status, project_id)
     VALUES ($1, $2, now(), now(), 'recording', 'assigned', $3)`,
    [meetingId, `evt-${meetingId}`, randomUUID()],
  );
  return meetingId;
}

describe("ConsentService.discardMeeting — integration (real SQL via pg-mem)", () => {
  let pool: PoolLike & Queryable;
  let botAdapter: FakeMeetingBotAdapter;
  let service: ConsentService;

  beforeEach(() => {
    pool = createTestPool();
    botAdapter = new FakeMeetingBotAdapter();
    service = new ConsentService(pool, botAdapter);
  });

  it("hard-deletes Transcript/Segment, writes consent_outcome + objection_* together, and logs metadata-only audit entry", async () => {
    const meetingId = await seedInFlightMeeting(pool);
    const transcriptId = randomUUID();
    await pool.query(
      `INSERT INTO transcript (id, meeting_id, provider, status) VALUES ($1, $2, 'vexa', 'processing')`,
      [transcriptId, meetingId],
    );
    await pool.query(
      `INSERT INTO segment (id, transcript_id, start_offset_ms, end_offset_ms, text, source)
       VALUES ($1, $2, 0, 1000, 'This is sensitive verbatim meeting content', 'bot')`,
      [randomUUID(), transcriptId],
    );

    const now = new Date("2026-03-01T12:00:00Z");
    const result = await service.discardMeeting(
      meetingId,
      { reportedBy: randomUUID(), note: "They asked us to stop recording" },
      now,
    );

    expect(result.consentOutcome).toBe("refused_discarded");
    expect(result.botStatus).toBe("not_captured");
    expect(result.notCapturedReason).toBe("consent_refused_discarded");

    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [
      meetingId,
    ]);
    expect(transcripts.rows).toHaveLength(0);

    const segments = await pool.query(
      "SELECT * FROM segment WHERE transcript_id = $1",
      [transcriptId],
    );
    expect(segments.rows).toHaveLength(0);

    const consent = await pool.query<{ objection_reported: boolean }>(
      "SELECT * FROM recording_consent WHERE meeting_id = $1",
      [meetingId],
    );
    expect(consent.rows[0]?.objection_reported).toBe(true);

    const auditEntries = await pool.query<Record<string, unknown>>(
      "SELECT * FROM audit_log_entry WHERE meeting_id = $1",
      [meetingId],
    );
    expect(auditEntries.rows).toHaveLength(1);
    const auditRow = auditEntries.rows[0] as Record<string, unknown>;
    expect(auditRow["reason_code"]).toBe("owner_reported_objection");

    // The spec's single most important invariant: no column on this table
    // could carry verbatim content, but assert it defensively too — no
    // value anywhere in the row contains the transcript text or the note.
    const serializedAuditRow = JSON.stringify(auditRow);
    expect(serializedAuditRow).not.toContain("sensitive verbatim meeting content");
    expect(serializedAuditRow).not.toContain("asked us to stop recording");
  });

  it("releases the vendor bot slot", async () => {
    const meetingId = await seedInFlightMeeting(pool);
    await service.discardMeeting(meetingId, { reportedBy: randomUUID() }, new Date());
    expect(botAdapter.leaveCallCount).toBe(1);
  });

  it("rejects discard once bot_status is completed, with a clear error", async () => {
    const meetingId = randomUUID();
    await pool.query(
      `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status)
       VALUES ($1, $2, now(), now(), 'completed')`,
      [meetingId, `evt-${meetingId}`],
    );

    await expect(
      service.discardMeeting(meetingId, { reportedBy: randomUUID() }, new Date()),
    ).rejects.toThrow(DiscardNotAllowedError);
  });
});

class SeededFakeClient extends RecordingFakeClient {
  constructor(
    private readonly meetingRow: Record<string, unknown>,
    failOnStatementIndex: number,
  ) {
    super(failOnStatementIndex);
  }

  override async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<{ rows: Row[] }> {
    if (text.startsWith("SELECT * FROM meeting")) {
      this.statements.push({ text, params });
      return { rows: [this.meetingRow as unknown as Row] };
    }
    return super.query<Row>(text, params);
  }
}

describe("ConsentService.discardMeeting — atomicity on failure", () => {
  it("issues ROLLBACK and never COMMITs when a write partway through the cascade fails", async () => {
    const meetingId = randomUUID();
    const meetingRow = {
      id: meetingId,
      project_id: null,
      assignment_status: "assigned",
      calendar_event_id: "evt-atomic",
      platform: "google_meet",
      scheduled_start: new Date(),
      scheduled_end: new Date(),
      ended_at: null,
      join_url: "https://meet.example/atomic",
      bot_status: "recording",
      not_captured_reason: null,
      consent_outcome: "proceeding",
      language_hint: null,
    };

    // Call order: 0 BEGIN, 1 SELECT meeting (intercepted above, still
    // recorded), 2 DELETE segment (the first write in the cascade — fail
    // here). Exercises withTransaction's catch-and-rollback path without
    // needing a real DB's rollback semantics (pg-mem's are unreliable —
    // see pg-mem-pool.ts).
    const client = new SeededFakeClient(meetingRow, 2);
    const pool: PoolLike = { connect: async () => client };
    const botAdapter = new FakeMeetingBotAdapter();
    const service = new ConsentService(pool, botAdapter);

    await expect(
      service.discardMeeting(meetingId, { reportedBy: randomUUID() }, new Date()),
    ).rejects.toThrow(/Simulated failure/);

    const statementTexts = client.statements.map((s) => s.text);
    expect(statementTexts).toContain("ROLLBACK");
    expect(statementTexts).not.toContain("COMMIT");
    // The statement after the failing one (writing recording_consent) must never have been issued.
    expect(statementTexts.some((text) => text.includes("INSERT INTO recording_consent"))).toBe(
      false,
    );
    expect(client.released).toBe(true);
  });
});
