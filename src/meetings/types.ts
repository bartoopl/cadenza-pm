// Domain types for the Meeting Capture & Consent feature.
// See .ai/specs/2026-12-06-cadenza-meeting-capture-consent.md (Data Model).

export type AssignmentStatus = "unassigned" | "assigned" | "ignored";
export type Platform = "google_meet";
export type BotStatus =
  | "scheduled"
  | "joining"
  | "in_lobby"
  | "recording"
  | "not_captured"
  | "completed"
  | "manual_upload";
export type NotCapturedReason =
  | "lobby_timeout"
  | "policy_rejected"
  | "consent_refused_discarded"
  | "technical_error"
  | "event_cancelled"
  | "unassigned_at_start"
  | "no_join_url";
export type ConsentOutcome = "proceeding" | "refused_discarded";
export type LanguageHint = "pl" | "en" | "mixed";

/**
 * The bot_status values where a vendor bot slot is actually held — a
 * Meeting in one of these is eligible for ConsentService.discardMeeting
 * and must have its vendor slot released (MeetingBotAdapter.leave) on
 * cancellation/ignore. Shared by MeetingService and ConsentService so the
 * two never drift independently.
 */
export const IN_FLIGHT_BOT_STATUSES: readonly BotStatus[] = ["joining", "in_lobby", "recording"];

export interface Meeting {
  id: string;
  projectId: string | null;
  assignmentStatus: AssignmentStatus;
  calendarEventId: string;
  platform: Platform;
  scheduledStart: Date;
  scheduledEnd: Date;
  endedAt: Date | null;
  joinUrl: string | null;
  botStatus: BotStatus;
  notCapturedReason: NotCapturedReason | null;
  consentOutcome: ConsentOutcome;
  languageHint: LanguageHint | null;
}

export type AnnouncementMethod = "member_verbal";

export interface RecordingConsent {
  id: string;
  meetingId: string;
  announcementMethod: AnnouncementMethod;
  objectionReported: boolean;
  objectionReportedBy: string | null;
  objectionReportedAt: Date | null;
  objectionNote: string | null;
}

export type TranscriptProvider = "vexa" | "manual_upload";
export type TranscriptStatus = "processing" | "ready" | "failed";
export type QualityFlag = "none" | "low_confidence";

export interface Transcript {
  id: string;
  meetingId: string;
  provider: TranscriptProvider;
  status: TranscriptStatus;
  qualityFlag: QualityFlag;
}

export type SegmentSource = "bot" | "manual_upload";

export interface Segment {
  id: string;
  transcriptId: string;
  speakerLabel: string | null;
  startOffsetMs: number;
  endOffsetMs: number;
  text: string;
  source: SegmentSource;
}

// "retention_expired" / "retention_window_expired" are added by F1c (see
// .ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md) — RetentionSweepService's
// time-triggered counterpart to ConsentService's owner-triggered "meeting_discarded".
export type AuditEvent = "meeting_discarded" | "retention_expired";
export type AuditReasonCode = "owner_reported_objection" | "retention_window_expired";

/**
 * Metadata-only by type: there is deliberately no field here that could hold
 * Segment.text or RecordingConsent.objection_note. Do not add one — see the
 * spec's Risks section and CODE_REVIEW.md.
 */
export interface AuditLogEntry {
  id: string;
  meetingId: string;
  event: AuditEvent;
  occurredAt: Date;
  reasonCode: AuditReasonCode;
}

interface MeetingRow {
  id: string;
  project_id: string | null;
  assignment_status: AssignmentStatus;
  calendar_event_id: string;
  platform: Platform;
  scheduled_start: Date;
  scheduled_end: Date;
  ended_at: Date | null;
  join_url: string | null;
  bot_status: BotStatus;
  not_captured_reason: NotCapturedReason | null;
  consent_outcome: ConsentOutcome;
  language_hint: LanguageHint | null;
}

export function mapMeetingRow(row: MeetingRow): Meeting {
  return {
    id: row.id,
    projectId: row.project_id,
    assignmentStatus: row.assignment_status,
    calendarEventId: row.calendar_event_id,
    platform: row.platform,
    scheduledStart: new Date(row.scheduled_start),
    scheduledEnd: new Date(row.scheduled_end),
    endedAt: row.ended_at ? new Date(row.ended_at) : null,
    joinUrl: row.join_url,
    botStatus: row.bot_status,
    notCapturedReason: row.not_captured_reason,
    consentOutcome: row.consent_outcome,
    languageHint: row.language_hint,
  };
}

interface RecordingConsentRow {
  id: string;
  meeting_id: string;
  announcement_method: AnnouncementMethod;
  objection_reported: boolean;
  objection_reported_by: string | null;
  objection_reported_at: Date | null;
  objection_note: string | null;
}

export function mapRecordingConsentRow(row: RecordingConsentRow): RecordingConsent {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    announcementMethod: row.announcement_method,
    objectionReported: row.objection_reported,
    objectionReportedBy: row.objection_reported_by,
    objectionReportedAt: row.objection_reported_at ? new Date(row.objection_reported_at) : null,
    objectionNote: row.objection_note,
  };
}

interface TranscriptRow {
  id: string;
  meeting_id: string;
  provider: TranscriptProvider;
  status: TranscriptStatus;
  quality_flag: QualityFlag;
}

export function mapTranscriptRow(row: TranscriptRow): Transcript {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    provider: row.provider,
    status: row.status,
    qualityFlag: row.quality_flag,
  };
}

interface SegmentRow {
  id: string;
  transcript_id: string;
  speaker_label: string | null;
  start_offset_ms: number;
  end_offset_ms: number;
  text: string;
  source: SegmentSource;
}

export function mapSegmentRow(row: SegmentRow): Segment {
  return {
    id: row.id,
    transcriptId: row.transcript_id,
    speakerLabel: row.speaker_label,
    startOffsetMs: row.start_offset_ms,
    endOffsetMs: row.end_offset_ms,
    text: row.text,
    source: row.source,
  };
}
