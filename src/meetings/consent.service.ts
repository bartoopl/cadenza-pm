import { randomUUID } from "node:crypto";
import { withTransaction, type PoolLike } from "../db.js";
import { DiscardNotAllowedError, MeetingNotFoundError } from "./meeting.service.js";
import type { MeetingBotAdapter } from "./meeting-bot-adapter.js";
import { mapMeetingRow, type Meeting } from "./types.js";

export interface DiscardMeetingInput {
  reportedBy: string;
  note?: string;
}

const DISCARDABLE_STATUSES = ["joining", "in_lobby", "recording"];

/**
 * Implements the spec's single most important invariant: on a manual
 * discard, hard-delete Transcript/Segment rows and write
 * `Meeting.consent_outcome` + `RecordingConsent.objection_*` atomically in
 * one transaction, plus a metadata-only AuditLogEntry that NEVER carries
 * `Segment.text` or `objection_note` — see the spec's Risks section.
 */
export class ConsentService {
  constructor(
    private readonly db: PoolLike,
    private readonly botAdapter: MeetingBotAdapter,
  ) {}

  async discardMeeting(meetingId: string, input: DiscardMeetingInput, now: Date): Promise<Meeting> {
    const meeting = await withTransaction(this.db, async (client) => {
      const { rows } = await client.query("SELECT * FROM meeting WHERE id = $1", [meetingId]);
      const row = rows[0];
      if (!row) throw new MeetingNotFoundError(meetingId);
      const current = mapMeetingRow(row as never);
      if (!DISCARDABLE_STATUSES.includes(current.botStatus)) {
        throw new DiscardNotAllowedError(current.botStatus);
      }

      await client.query(
        "DELETE FROM segment WHERE transcript_id IN (SELECT id FROM transcript WHERE meeting_id = $1)",
        [meetingId],
      );
      await client.query("DELETE FROM transcript WHERE meeting_id = $1", [meetingId]);

      const consentId = randomUUID();
      await client.query(
        `INSERT INTO recording_consent (id, meeting_id, objection_reported, objection_reported_by, objection_reported_at, objection_note)
         VALUES ($1, $2, true, $3, $4, $5)
         ON CONFLICT (meeting_id) DO UPDATE SET
           objection_reported = true,
           objection_reported_by = $3,
           objection_reported_at = $4,
           objection_note = $5,
           updated_at = now()`,
        [consentId, meetingId, input.reportedBy, now, input.note ?? null],
      );

      const updatedMeeting = await client.query(
        `UPDATE meeting SET
           consent_outcome = 'refused_discarded',
           bot_status = 'not_captured',
           not_captured_reason = 'consent_refused_discarded',
           ended_at = $2,
           updated_at = now()
         WHERE id = $1 RETURNING *`,
        [meetingId, now],
      );

      // Metadata only: meeting_id, event, timestamps, reason_code. Never
      // Segment.text or input.note — see class docstring.
      const auditId = randomUUID();
      await client.query(
        `INSERT INTO audit_log_entry (id, meeting_id, event, occurred_at, reason_code)
         VALUES ($1, $2, 'meeting_discarded', $3, 'owner_reported_objection')`,
        [auditId, meetingId, now],
      );

      return mapMeetingRow(updatedMeeting.rows[0] as never);
    });

    // Releasing the vendor bot slot is best-effort and happens outside the
    // DB transaction: a slow/unreachable vendor API must not hold a DB lock
    // or block the consent/audit write this cascade exists to guarantee.
    await this.botAdapter.leave(meetingId).catch(() => undefined);

    return meeting;
  }
}
