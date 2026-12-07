import { randomUUID } from "node:crypto";
import type { Queryable } from "../db.js";
import type { AuditEvent, AuditReasonCode } from "./types.js";

export interface DeleteTranscriptsInput {
  meetingId: string;
  event: AuditEvent;
  reasonCode: AuditReasonCode;
  occurredAt: Date;
}

/**
 * The hard-delete + metadata-only-audit cascade shared by
 * `ConsentService.discardMeeting` (owner-triggered, `meeting_discarded`) and
 * `RetentionSweepService` (time-triggered, `retention_expired`) — see
 * .ai/specs/2026-12-06-cadenza-meeting-capture-consent.md (Risks) and
 * .ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md.
 *
 * Takes the already-open transaction `client` rather than owning a
 * connection itself: `ConsentService` runs this as one step inside a larger
 * transaction that also writes `Meeting`/`RecordingConsent` atomically;
 * `RetentionSweepService` runs it alone, one transaction per Transcript.
 * Never writes `Segment.text` or any other verbatim content to
 * `audit_log_entry` — metadata only (`meeting_id`, `event`, `occurred_at`,
 * `reason_code`).
 */
export class TranscriptDeletionService {
  async deleteForMeeting(client: Queryable, input: DeleteTranscriptsInput): Promise<void> {
    await client.query(
      "DELETE FROM segment WHERE transcript_id IN (SELECT id FROM transcript WHERE meeting_id = $1)",
      [input.meetingId],
    );
    await client.query("DELETE FROM transcript WHERE meeting_id = $1", [input.meetingId]);

    const auditId = randomUUID();
    await client.query(
      `INSERT INTO audit_log_entry (id, meeting_id, event, occurred_at, reason_code)
       VALUES ($1, $2, $3, $4, $5)`,
      [auditId, input.meetingId, input.event, input.occurredAt, input.reasonCode],
    );
  }
}
