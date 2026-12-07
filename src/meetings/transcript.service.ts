import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.js";
import { MeetingNotFoundError } from "./meeting.service.js";
import { isLowConfidence } from "./scheduling.js";
import { mapMeetingRow, mapTranscriptRow, type Transcript, type TranscriptProvider } from "./types.js";

export class TranscriptNotFoundError extends Error {
  constructor(meetingId: string) {
    super(`Transcript not found for meeting: ${meetingId}`);
    this.name = "TranscriptNotFoundError";
  }
}

export interface IngestableSegment {
  speakerLabel: string | null;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
}

const DEFAULT_LOW_CONFIDENCE_THRESHOLD_PERCENT = 80;

/** Implementation steps 8 & 9: maps bot-captured segments into rows, and flags low-coverage captures. */
export class TranscriptService {
  constructor(private readonly db: Queryable) {}

  private async getOrCreateTranscript(meetingId: string, provider: TranscriptProvider): Promise<Transcript> {
    const { rows } = await this.db.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    const existing = rows[0];
    if (existing) return mapTranscriptRow(existing as never);

    const id = randomUUID();
    const inserted = await this.db.query(
      `INSERT INTO transcript (id, meeting_id, provider) VALUES ($1, $2, $3) RETURNING *`,
      [id, meetingId, provider],
    );
    return mapTranscriptRow(inserted.rows[0] as never);
  }

  async ingestSegments(
    meetingId: string,
    segments: IngestableSegment[],
    provider: TranscriptProvider = "vexa",
  ): Promise<Transcript> {
    const transcript = await this.getOrCreateTranscript(meetingId, provider);
    for (const segment of segments) {
      const id = randomUUID();
      await this.db.query(
        `INSERT INTO segment (id, transcript_id, speaker_label, start_offset_ms, end_offset_ms, text, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'bot')`,
        [id, transcript.id, segment.speakerLabel, segment.startOffsetMs, segment.endOffsetMs, segment.text],
      );
    }
    return transcript;
  }

  /** Implementation step 8/9: marks the transcript ready and sets `quality_flag` from capture coverage. */
  async markReady(
    meetingId: string,
    now: Date,
    thresholdPercent: number = DEFAULT_LOW_CONFIDENCE_THRESHOLD_PERCENT,
  ): Promise<Transcript> {
    const meetingRows = await this.db.query("SELECT * FROM meeting WHERE id = $1", [meetingId]);
    const meetingRow = meetingRows.rows[0];
    if (!meetingRow) throw new MeetingNotFoundError(meetingId);
    const meeting = mapMeetingRow(meetingRow as never);

    const transcriptRows = await this.db.query("SELECT * FROM transcript WHERE meeting_id = $1", [meetingId]);
    const transcriptRow = transcriptRows.rows[0];
    if (!transcriptRow) throw new TranscriptNotFoundError(meetingId);
    const transcript = mapTranscriptRow(transcriptRow as never);

    const segmentRows = await this.db.query<{ end_offset_ms: number }>(
      "SELECT end_offset_ms FROM segment WHERE transcript_id = $1",
      [transcript.id],
    );
    const capturedDurationMs = segmentRows.rows.reduce(
      (max, row) => Math.max(max, row.end_offset_ms),
      0,
    );
    const actualDurationMs = Math.max(0, now.getTime() - meeting.scheduledStart.getTime());
    const qualityFlag = isLowConfidence(capturedDurationMs, actualDurationMs, thresholdPercent)
      ? "low_confidence"
      : "none";

    const updated = await this.db.query(
      `UPDATE transcript SET status = 'ready', quality_flag = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [transcript.id, qualityFlag],
    );
    return mapTranscriptRow(updated.rows[0] as never);
  }
}
