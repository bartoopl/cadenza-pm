import { randomUUID } from "node:crypto";
import { withTransaction, type PoolLike } from "../db.js";
import { MeetingNotFoundError, PlaybookRequiredError } from "./meeting.service.js";
import type { PlaybookLookup } from "./playbook-lookup.js";
import { mapMeetingRow, mapTranscriptRow, type Transcript } from "./types.js";

export class EmptyTranscriptFileError extends Error {
  constructor() {
    super("Transcript file is empty");
    this.name = "EmptyTranscriptFileError";
  }
}

export class UnsupportedTranscriptFormatError extends Error {
  constructor() {
    super(
      "Unsupported file format: only plain text, or 'Name: text' speaker-tagged text, is accepted",
    );
    this.name = "UnsupportedTranscriptFormatError";
  }
}

export class ProjectAssignmentRequiredError extends Error {
  constructor(meetingId: string) {
    super(`Meeting ${meetingId} is not assigned to a Project; projectId is required to upload a transcript`);
    this.name = "ProjectAssignmentRequiredError";
  }
}

export interface UploadTranscriptInput {
  content: Buffer;
  projectId?: string;
}

export type UploadOutcome = "created" | "replaced";

export interface UploadTranscriptResult {
  transcript: Transcript;
  outcome: UploadOutcome;
}

interface ParsedLine {
  speakerLabel: string | null;
  text: string;
}

// "Name: text" per line (App Spec/F1b): the label is restricted to a short,
// letter-led run of characters so an untagged line that merely contains a
// colon (e.g. "Let's meet at 10:00") is not mistaken for a tagged one.
const TAGGED_LINE_PATTERN = /^([A-Za-z][A-Za-z0-9 .'-]{0,39}):\s(.+)$/;

/** Exported for direct unit testing of the per-line parsing rule (Edge Cases 2 & 3). */
export function parseTranscriptLines(text: string): ParsedLine[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const match = TAGGED_LINE_PATTERN.exec(line);
      if (!match) return { speakerLabel: null, text: line };
      return { speakerLabel: match[1] ?? null, text: match[2] ?? "" };
    });
}

function isValidUtf8(buffer: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

/**
 * Implements the Manual Transcript Upload spec's `TranscriptUploadService`:
 * a second producer of `Transcript`/`Segment` rows (`provider`/`source =
 * manual_upload`) beside `TranscriptService`, reusing the parent spec's
 * schema rather than owning any of it.
 */
export class TranscriptUploadService {
  constructor(
    private readonly db: PoolLike,
    private readonly playbookLookup: PlaybookLookup,
  ) {}

  async uploadTranscript(meetingId: string, input: UploadTranscriptInput): Promise<UploadTranscriptResult> {
    // Edge Case 1 / Implementation step 2: reject empty/binary input before
    // touching the database at all, so no rejected attempt can leave any
    // trace — not even a transaction is opened.
    if (input.content.length === 0) throw new EmptyTranscriptFileError();
    if (input.content.includes(0) || !isValidUtf8(input.content)) {
      throw new UnsupportedTranscriptFormatError();
    }

    const lines = parseTranscriptLines(input.content.toString("utf8"));
    if (lines.length === 0) throw new EmptyTranscriptFileError();

    const qualityFlag = lines.some((line) => line.speakerLabel === null) ? "low_confidence" : "none";

    return withTransaction(this.db, async (client) => {
      const meetingRows = await client.query("SELECT * FROM meeting WHERE id = $1", [meetingId]);
      const meetingRow = meetingRows.rows[0];
      if (!meetingRow) throw new MeetingNotFoundError(meetingId);
      const meeting = mapMeetingRow(meetingRow as never);

      // Edge Case 5 / Implementation step 3: assignment and the
      // Transcript+Segment write commit together or not at all — the
      // Playbook-blocked check runs, and can still throw, before any write
      // in this transaction, so an abandoned/invalid upload leaves
      // Meeting.project_id unset and no Transcript behind.
      if (meeting.assignmentStatus !== "assigned") {
        if (!input.projectId) throw new ProjectAssignmentRequiredError(meetingId);
        const hasPlaybook = await this.playbookLookup.hasPlaybook(input.projectId);
        if (!hasPlaybook) throw new PlaybookRequiredError(input.projectId);

        await client.query(
          `UPDATE meeting SET assignment_status = 'assigned', project_id = $2, updated_at = now() WHERE id = $1`,
          [meetingId, input.projectId],
        );
      }

      // Edge Case 4 / Implementation step 4: replace rather than duplicate-
      // insert, since meeting_id is unique on transcript.
      const existingRows = await client.query("SELECT id FROM transcript WHERE meeting_id = $1", [meetingId]);
      const existing = existingRows.rows[0] as { id: string } | undefined;
      const outcome: UploadOutcome = existing ? "replaced" : "created";

      if (existing) {
        await client.query("DELETE FROM segment WHERE transcript_id = $1", [existing.id]);
        await client.query("DELETE FROM transcript WHERE id = $1", [existing.id]);
      }

      const transcriptId = randomUUID();
      const insertedTranscript = await client.query(
        `INSERT INTO transcript (id, meeting_id, provider, status, quality_flag)
         VALUES ($1, $2, 'manual_upload', 'ready', $3) RETURNING *`,
        [transcriptId, meetingId, qualityFlag],
      );

      // No audio to time segments against (Architecture: "no audio
      // processing") — the offset columns exist to preserve a stable,
      // readable order, not real timing, so they are just the line index.
      for (const [index, line] of lines.entries()) {
        await client.query(
          `INSERT INTO segment (id, transcript_id, speaker_label, start_offset_ms, end_offset_ms, text, source)
           VALUES ($1, $2, $3, $4, $5, $6, 'manual_upload')`,
          [randomUUID(), transcriptId, line.speakerLabel, index, index + 1, line.text],
        );
      }

      return { transcript: mapTranscriptRow(insertedTranscript.rows[0] as never), outcome };
    });
  }
}
