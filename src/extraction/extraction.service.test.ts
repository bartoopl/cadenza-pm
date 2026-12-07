import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { FakeCalendarAdapter } from "../meetings/calendar-adapter.fake.js";
import { createExtractionTestPool } from "../meetings/test-support/pg-mem-pool.js";
import { ExtractionService } from "./extraction.service.js";
import { FakeLlmAdapter } from "./llm-adapter.fake.js";
import type { ExtractionRun } from "./types.js";

async function seedWorkspace(pool: Queryable): Promise<string> {
  const id = randomUUID();
  await pool.query("INSERT INTO workspace (id, name, singleton) VALUES ($1, 'Test Workspace', true)", [id]);
  return id;
}

async function seedMeeting(
  pool: Queryable,
): Promise<{ meetingId: string; projectId: string; calendarEventId: string }> {
  const meetingId = randomUUID();
  const projectId = randomUUID();
  const calendarEventId = `evt-${meetingId}`;
  await pool.query(
    `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status, assignment_status, project_id)
     VALUES ($1, $2, $3, $3, 'completed', 'assigned', $4)`,
    [meetingId, calendarEventId, new Date("2026-04-01T10:00:00Z"), projectId],
  );
  return { meetingId, projectId, calendarEventId };
}

async function seedReadyTranscriptWithSegments(
  pool: Queryable,
  meetingId: string,
  segments: Array<{ speakerLabel: string | null; text: string }>,
): Promise<string[]> {
  const transcriptId = randomUUID();
  await pool.query(
    `INSERT INTO transcript (id, meeting_id, provider, status) VALUES ($1, $2, 'vexa', 'ready')`,
    [transcriptId, meetingId],
  );
  const ids: string[] = [];
  for (const [index, segment] of segments.entries()) {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO segment (id, transcript_id, speaker_label, start_offset_ms, end_offset_ms, text, source)
       VALUES ($1, $2, $3, $4, $5, $6, 'bot')`,
      [id, transcriptId, segment.speakerLabel, index * 1000, (index + 1) * 1000, segment.text],
    );
    ids.push(id);
  }
  return ids;
}

describe("ExtractionService", () => {
  let pool: PoolLike & Queryable;
  let llmAdapter: FakeLlmAdapter;
  let calendarAdapter: FakeCalendarAdapter;
  let service: ExtractionService;

  beforeEach(() => {
    pool = createExtractionTestPool();
    llmAdapter = new FakeLlmAdapter();
    calendarAdapter = new FakeCalendarAdapter();
    service = new ExtractionService(pool, llmAdapter, calendarAdapter);
  });

  // Implementation step 1
  it("creates exactly one new ExtractionRun for the Meeting (never zero, never two)", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "Let's ship it." }]);

    const run = await service.startExtractionRun(meetingId, new Date());

    const { rows } = await pool.query("SELECT * FROM extraction_run WHERE meeting_id = $1", [meetingId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["id"]).toBe(run.id);
  });

  // Implementation step 2 (part 1)
  it("a transcript with no extractable content yields zero persisted ExtractedItem rows and a completed run", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "Just chit-chat." }]);
    // Nothing programmed on the FakeLlmAdapter: defaults to { items: [] }.

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("completed");
    const items = await pool.query("SELECT * FROM extracted_item WHERE extraction_run_id = $1", [run.id]);
    expect(items.rows).toHaveLength(0);
  });

  // Implementation step 2 (part 2) / edge case 2
  it("persists a candidate citing a real but semantically-wrong Segment — Evidence presence is checked, not correctness", async () => {
    await seedWorkspace(pool);
    const { meetingId, projectId } = await seedMeeting(pool);
    const segmentIds = await seedReadyTranscriptWithSegments(pool, meetingId, [
      { speakerLabel: "Alice", text: "We should ship the API by Friday." },
      { speakerLabel: "Bob", text: "Lunch was good today." },
    ]);
    llmAdapter.programResponse([
      {
        kind: "decision",
        summaryText: "Ship the API by Friday",
        evidenceSegmentIds: [segmentIds[1] as string], // a real id, but the "wrong" segment
        confidence: 0.9,
        isClientFacing: null,
        severity: null,
      },
    ]);

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("completed");
    const items = await pool.query("SELECT * FROM extracted_item WHERE extraction_run_id = $1", [run.id]);
    expect(items.rows).toHaveLength(1);
    expect(items.rows[0]?.["project_id"]).toBe(projectId);
  });

  // X4: an item with zero evidence_segment_ids, or one citing an id outside the request, is discarded
  it("discards a candidate with zero evidence or a segment id outside this run's transcript (X4)", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "Some decision." }]);
    llmAdapter.programResponse([
      { kind: "decision", summaryText: "No evidence", evidenceSegmentIds: [], confidence: null, isClientFacing: null, severity: null },
      {
        kind: "decision",
        summaryText: "Fabricated evidence",
        evidenceSegmentIds: [randomUUID()],
        confidence: null,
        isClientFacing: null,
        severity: null,
      },
    ]);

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("completed");
    const items = await pool.query("SELECT * FROM extracted_item WHERE extraction_run_id = $1", [run.id]);
    expect(items.rows).toHaveLength(0);
  });

  // Implementation step 2 (part 3) / edge case 12
  it("a malformed/unparseable LLM response produces a failed run, never a silent zero-item completed one", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "..." }]);
    // One retry (edge case 12): program the malformed response twice so both attempts fail.
    llmAdapter.programRawResponse({ not_items: "garbage" });
    llmAdapter.programRawResponse({ not_items: "garbage" });

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("failed");
    const items = await pool.query("SELECT * FROM extracted_item WHERE extraction_run_id = $1", [run.id]);
    expect(items.rows).toHaveLength(0);
  });

  // Edge case 1: API error/timeout, one retry then failed
  it("an LLM API error on both attempts marks the run failed, never crashing unhandled", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "..." }]);
    llmAdapter.programError(new Error("simulated timeout"));
    llmAdapter.programError(new Error("simulated timeout"));

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("failed");
  });

  // Edge case 1 (retry succeeds): first attempt fails, the retry succeeds
  it("recovers within the same run when the first attempt fails but the retry succeeds", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    const segmentIds = await seedReadyTranscriptWithSegments(pool, meetingId, [
      { speakerLabel: "Alice", text: "We decided to use Postgres." },
    ]);
    llmAdapter.programError(new Error("transient failure"));
    llmAdapter.programResponse([
      {
        kind: "decision",
        summaryText: "Use Postgres",
        evidenceSegmentIds: [segmentIds[0] as string],
        confidence: 0.95,
        isClientFacing: null,
        severity: null,
      },
    ]);

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("completed");
    const { rows } = await pool.query("SELECT * FROM extraction_run WHERE meeting_id = $1", [meetingId]);
    expect(rows).toHaveLength(1); // still exactly one ExtractionRun row — the retry did not create a second one
  });

  // Scope-bridging gap: missing singleton Workspace row treated like an LLM failure
  it("treats a missing singleton Workspace row like an LLM failure (scope-bridging gap)", async () => {
    const { meetingId } = await seedMeeting(pool); // no seedWorkspace() call
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "..." }]);

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("failed");
  });

  // Edge case 10: zero Segments is "legitimately zero items," not a failure
  it("treats a Meeting with zero Segments as a completed run with zero items, not a failure (edge case 10)", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, []);

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("completed");
  });

  // Implementation step 4
  it("persists is_client_facing = true when the LLM leaves it ambiguous, without a human acting", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    const segmentIds = await seedReadyTranscriptWithSegments(pool, meetingId, [
      { speakerLabel: "Alice", text: "We need to update the pricing page." },
    ]);
    llmAdapter.programResponse([
      {
        kind: "action_item",
        summaryText: "Update the pricing page",
        evidenceSegmentIds: [segmentIds[0] as string],
        confidence: 0.8,
        isClientFacing: null,
        severity: null,
      },
    ]);

    const run = await service.startExtractionRun(meetingId, new Date());

    const { rows } = await pool.query(
      `SELECT ai.is_client_facing FROM action_item ai
       JOIN extracted_item ei ON ei.id = ai.extracted_item_id
       WHERE ei.extraction_run_id = $1`,
      [run.id],
    );
    expect(rows[0]?.["is_client_facing"]).toBe(true);
  });

  it("never flips an explicit is_client_facing = false proposal to true", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    const segmentIds = await seedReadyTranscriptWithSegments(pool, meetingId, [
      { speakerLabel: "Alice", text: "Internal refactor of the build pipeline." },
    ]);
    llmAdapter.programResponse([
      {
        kind: "action_item",
        summaryText: "Refactor the build pipeline",
        evidenceSegmentIds: [segmentIds[0] as string],
        confidence: 0.8,
        isClientFacing: false,
        severity: null,
      },
    ]);

    const run = await service.startExtractionRun(meetingId, new Date());

    const { rows } = await pool.query(
      `SELECT ai.is_client_facing FROM action_item ai
       JOIN extracted_item ei ON ei.id = ai.extracted_item_id
       WHERE ei.extraction_run_id = $1`,
      [run.id],
    );
    expect(rows[0]?.["is_client_facing"]).toBe(false);
  });

  // Implementation step 5
  it("fires ExtractionRunCompleted exactly once per completed run, after all its items are persisted", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    const segmentIds = await seedReadyTranscriptWithSegments(pool, meetingId, [
      { speakerLabel: "Alice", text: "Risk: vendor may delay delivery." },
    ]);
    llmAdapter.programResponse([
      {
        kind: "risk",
        summaryText: "Vendor may delay delivery",
        evidenceSegmentIds: [segmentIds[0] as string],
        confidence: 0.6,
        isClientFacing: null,
        severity: null,
      },
    ]);

    let emitCount = 0;
    let itemCountAtEmit = -1;
    const completedEvent = new Promise<void>((resolve) => {
      service.once("ExtractionRunCompleted", (completed: ExtractionRun) => {
        emitCount += 1;
        void pool
          .query("SELECT * FROM extracted_item WHERE extraction_run_id = $1", [completed.id])
          .then((result) => {
            itemCountAtEmit = result.rows.length;
            resolve();
          });
      });
    });

    await service.startExtractionRun(meetingId, new Date());
    await completedEvent;

    expect(emitCount).toBe(1);
    expect(itemCountAtEmit).toBe(1);
  });

  it("never emits ExtractionRunCompleted for a failed run", async () => {
    await seedWorkspace(pool);
    const { meetingId } = await seedMeeting(pool);
    await seedReadyTranscriptWithSegments(pool, meetingId, [{ speakerLabel: "Alice", text: "..." }]);
    llmAdapter.programError(new Error("down"));
    llmAdapter.programError(new Error("down"));

    let emitCount = 0;
    service.on("ExtractionRunCompleted", () => {
      emitCount += 1;
    });

    const run = await service.startExtractionRun(meetingId, new Date());

    expect(run.status).toBe("failed");
    expect(emitCount).toBe(0);
  });
});
