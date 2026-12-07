import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { PoolLike, Queryable } from "../db.js";
import { FakePlaybookLookup } from "./playbook-lookup.js";
import { MeetingNotFoundError, PlaybookRequiredError } from "./meeting.service.js";
import { createTestPool } from "./test-support/pg-mem-pool.js";
import {
  EmptyTranscriptFileError,
  ProjectAssignmentRequiredError,
  TranscriptUploadService,
  UnsupportedTranscriptFormatError,
} from "./transcript-upload.service.js";

async function seedMeeting(
  pool: Queryable,
  options: { assignmentStatus?: "assigned" | "unassigned"; projectId?: string } = {},
): Promise<string> {
  const meetingId = randomUUID();
  const assignmentStatus = options.assignmentStatus ?? "assigned";
  const projectId = assignmentStatus === "assigned" ? options.projectId ?? randomUUID() : null;
  // not_captured_reason is required by the parent spec's CHECK constraint
  // whenever bot_status = 'not_captured'.
  await pool.query(
    `INSERT INTO meeting (id, calendar_event_id, scheduled_start, scheduled_end, bot_status, not_captured_reason, assignment_status, project_id)
     VALUES ($1, $2, now(), now(), 'not_captured', 'no_join_url', $3, $4)`,
    [meetingId, `evt-${meetingId}`, assignmentStatus, projectId],
  );
  return meetingId;
}

describe("TranscriptUploadService", () => {
  let pool: PoolLike & Queryable;
  let playbookLookup: FakePlaybookLookup;
  let service: TranscriptUploadService;

  beforeEach(() => {
    pool = createTestPool();
    playbookLookup = new FakePlaybookLookup();
    service = new TranscriptUploadService(pool, playbookLookup);
  });

  it("parses a plain-text file with every Segment.speaker_label null and flags low_confidence", async () => {
    const meetingId = await seedMeeting(pool);
    const content = Buffer.from("Hello everyone\nLet's get started\nSounds good", "utf8");

    const result = await service.uploadTranscript(meetingId, { content });

    expect(result.outcome).toBe("created");
    expect(result.transcript.qualityFlag).toBe("low_confidence");
    const segments = await pool.query<{ speaker_label: string | null }>(
      "SELECT speaker_label FROM segment WHERE transcript_id = $1 ORDER BY start_offset_ms",
      [result.transcript.id],
    );
    expect(segments.rows).toHaveLength(3);
    expect(segments.rows.every((row) => row.speaker_label === null)).toBe(true);
  });

  it("parses a fully speaker-tagged file with every Segment.speaker_label set and no low_confidence flag", async () => {
    const meetingId = await seedMeeting(pool);
    const content = Buffer.from("Alice: Hello everyone\nBob: Let's get started", "utf8");

    const result = await service.uploadTranscript(meetingId, { content });

    expect(result.transcript.qualityFlag).toBe("none");
    const segments = await pool.query<{ speaker_label: string | null; text: string }>(
      "SELECT speaker_label, text FROM segment WHERE transcript_id = $1 ORDER BY start_offset_ms",
      [result.transcript.id],
    );
    expect(segments.rows).toEqual([
      { speaker_label: "Alice", text: "Hello everyone" },
      { speaker_label: "Bob", text: "Let's get started" },
    ]);
  });

  it("parses a partially-tagged file per-line, with no all-or-nothing rejection, and flags low_confidence", async () => {
    const meetingId = await seedMeeting(pool);
    const content = Buffer.from("Alice: Hello everyone\nSomeone coughs\nBob: Let's get started\nunclear audio", "utf8");

    const result = await service.uploadTranscript(meetingId, { content });

    expect(result.transcript.qualityFlag).toBe("low_confidence");
    const segments = await pool.query<{ speaker_label: string | null; text: string }>(
      "SELECT speaker_label, text FROM segment WHERE transcript_id = $1 ORDER BY start_offset_ms",
      [result.transcript.id],
    );
    expect(segments.rows).toEqual([
      { speaker_label: "Alice", text: "Hello everyone" },
      { speaker_label: null, text: "Someone coughs" },
      { speaker_label: "Bob", text: "Let's get started" },
      { speaker_label: null, text: "unclear audio" },
    ]);
  });

  it("rejects an empty file with no Transcript row created", async () => {
    const meetingId = await seedMeeting(pool);

    await expect(service.uploadTranscript(meetingId, { content: Buffer.alloc(0) })).rejects.toThrow(
      EmptyTranscriptFileError,
    );

    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(0);
  });

  it("rejects a whitespace-only file as empty with no Transcript row created", async () => {
    const meetingId = await seedMeeting(pool);

    await expect(
      service.uploadTranscript(meetingId, { content: Buffer.from("   \n\n  \n", "utf8") }),
    ).rejects.toThrow(EmptyTranscriptFileError);

    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(0);
  });

  it("rejects a binary file with no Transcript row created", async () => {
    const meetingId = await seedMeeting(pool);
    // Random bytes including a NUL byte and invalid UTF-8 sequences — stands
    // in for an audio/video/binary upload without needing a real media file.
    const content = Buffer.from([0x00, 0xff, 0xfe, 0x00, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    await expect(service.uploadTranscript(meetingId, { content })).rejects.toThrow(
      UnsupportedTranscriptFormatError,
    );

    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(0);
  });

  it("fails an unassigned Meeting with no projectId, leaving project_id unset and no Transcript", async () => {
    const meetingId = await seedMeeting(pool, { assignmentStatus: "unassigned" });
    const content = Buffer.from("Hello everyone", "utf8");

    await expect(service.uploadTranscript(meetingId, { content })).rejects.toThrow(
      ProjectAssignmentRequiredError,
    );

    const meetingRows = await pool.query<{ project_id: string | null; assignment_status: string }>(
      "SELECT project_id, assignment_status FROM meeting WHERE id = $1",
      [meetingId],
    );
    expect(meetingRows.rows[0]?.project_id).toBeNull();
    expect(meetingRows.rows[0]?.assignment_status).toBe("unassigned");
    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(0);
  });

  it("fails an unassigned Meeting whose given Project has no Playbook, leaving project_id unset and no Transcript", async () => {
    const projectWithoutPlaybook = randomUUID();
    playbookLookup = new FakePlaybookLookup(new Set([projectWithoutPlaybook]));
    service = new TranscriptUploadService(pool, playbookLookup);
    const meetingId = await seedMeeting(pool, { assignmentStatus: "unassigned" });
    const content = Buffer.from("Hello everyone", "utf8");

    await expect(
      service.uploadTranscript(meetingId, { content, projectId: projectWithoutPlaybook }),
    ).rejects.toThrow(PlaybookRequiredError);

    const meetingRows = await pool.query<{ project_id: string | null }>(
      "SELECT project_id FROM meeting WHERE id = $1",
      [meetingId],
    );
    expect(meetingRows.rows[0]?.project_id).toBeNull();
    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(0);
  });

  it("commits both the Project assignment and the Transcript+Segment write for an unassigned Meeting with a valid Project", async () => {
    const meetingId = await seedMeeting(pool, { assignmentStatus: "unassigned" });
    const projectId = randomUUID();
    const content = Buffer.from("Alice: Hello everyone", "utf8");

    const result = await service.uploadTranscript(meetingId, { content, projectId });

    expect(result.outcome).toBe("created");
    const meetingRows = await pool.query<{ project_id: string | null; assignment_status: string }>(
      "SELECT project_id, assignment_status FROM meeting WHERE id = $1",
      [meetingId],
    );
    expect(meetingRows.rows[0]?.assignment_status).toBe("assigned");
    expect(meetingRows.rows[0]?.project_id).toBe(projectId);
    const transcripts = await pool.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    expect(transcripts.rows).toHaveLength(1);
  });

  it("replaces an existing Transcript for the Meeting, leaving exactly one row reflecting the new content", async () => {
    const meetingId = await seedMeeting(pool);
    const first = await service.uploadTranscript(meetingId, {
      content: Buffer.from("Alice: First upload", "utf8"),
    });
    expect(first.outcome).toBe("created");

    const second = await service.uploadTranscript(meetingId, {
      content: Buffer.from("Bob: Second upload", "utf8"),
    });

    expect(second.outcome).toBe("replaced");
    const transcripts = await pool.query<{ id: string }>("SELECT id FROM transcript WHERE meeting_id = $1", [
      meetingId,
    ]);
    expect(transcripts.rows).toHaveLength(1);
    expect(transcripts.rows[0]?.id).toBe(second.transcript.id);
    expect(transcripts.rows[0]?.id).not.toBe(first.transcript.id);

    const segments = await pool.query<{ speaker_label: string | null; text: string }>(
      "SELECT speaker_label, text FROM segment WHERE transcript_id = $1",
      [second.transcript.id],
    );
    expect(segments.rows).toEqual([{ speaker_label: "Bob", text: "Second upload" }]);

    const oldSegments = await pool.query("SELECT * FROM segment WHERE transcript_id = $1", [
      first.transcript.id,
    ]);
    expect(oldSegments.rows).toHaveLength(0);
  });

  it("throws MeetingNotFoundError for an unknown Meeting", async () => {
    await expect(
      service.uploadTranscript(randomUUID(), { content: Buffer.from("Hello", "utf8") }),
    ).rejects.toThrow(MeetingNotFoundError);
  });
});
