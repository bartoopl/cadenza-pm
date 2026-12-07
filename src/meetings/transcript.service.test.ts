import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { TranscriptService } from "./transcript.service.js";
import { createTestPool } from "./test-support/pg-mem-pool.js";

async function seedMeeting(
  pool: Queryable,
  overrides: { scheduledStart: Date; endedAt?: Date } = { scheduledStart: new Date() },
): Promise<string> {
  const meetingId = randomUUID();
  await pool.query(
    `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status, assignment_status, project_id)
     VALUES ($1, $2, $3, $3, 'recording', 'assigned', $4)`,
    [meetingId, `evt-${meetingId}`, overrides.scheduledStart, randomUUID()],
  );
  return meetingId;
}

describe("TranscriptService", () => {
  let pool: PoolLike & Queryable;
  let service: TranscriptService;

  beforeEach(() => {
    pool = createTestPool();
    service = new TranscriptService(pool);
  });

  it("maps captured segments into Segment rows under a Transcript for the Meeting", async () => {
    const meetingId = await seedMeeting(pool, { scheduledStart: new Date("2026-04-01T10:00:00Z") });

    const transcript = await service.ingestSegments(meetingId, [
      { speakerLabel: "Alice", startOffsetMs: 0, endOffsetMs: 5000, text: "Hello" },
      { speakerLabel: "Bob", startOffsetMs: 5000, endOffsetMs: 12000, text: "Hi there" },
    ]);

    expect(transcript.meetingId).toBe(meetingId);
    const segments = await pool.query("SELECT * FROM segment WHERE transcript_id = $1", [
      transcript.id,
    ]);
    expect(segments.rows).toHaveLength(2);
  });

  it("marks a complete capture ready without the low_confidence flag", async () => {
    const scheduledStart = new Date("2026-04-01T10:00:00Z");
    const meetingId = await seedMeeting(pool, { scheduledStart });
    await service.ingestSegments(meetingId, [
      { speakerLabel: null, startOffsetMs: 0, endOffsetMs: 598_000, text: "..." },
    ]);

    const now = new Date(scheduledStart.getTime() + 600_000); // 10 minutes elapsed, ~99.7% captured
    const transcript = await service.markReady(meetingId, now, 80);

    expect(transcript.status).toBe("ready");
    expect(transcript.qualityFlag).toBe("none");
  });

  it("flags a meeting with a simulated mid-call drop as low_confidence", async () => {
    const scheduledStart = new Date("2026-04-01T10:00:00Z");
    const meetingId = await seedMeeting(pool, { scheduledStart });
    await service.ingestSegments(meetingId, [
      { speakerLabel: null, startOffsetMs: 0, endOffsetMs: 60_000, text: "..." },
    ]);

    const now = new Date(scheduledStart.getTime() + 600_000); // 10 minutes elapsed, 10% captured
    const transcript = await service.markReady(meetingId, now, 80);

    expect(transcript.qualityFlag).toBe("low_confidence");
  });
});
