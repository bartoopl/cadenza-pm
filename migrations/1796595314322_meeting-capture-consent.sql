-- Up Migration

-- calendar_connection is a scope addition beyond this feature spec's Data Model
-- table (which owns Meeting/RecordingConsent/Transcript/Segment/AuditLogEntry
-- only): Workspace/CalendarConnection persistence belongs to a not-yet-built
-- spec, but ConnectCalendar needs *some* durable state to satisfy its own API
-- contract. Modeled as a singleton row (single-tenant MVP, no Workspace table
-- to key on yet) so it can be replaced by a real per-Workspace table without
-- an application-visible contract change.
CREATE TABLE calendar_connection (
  id uuid PRIMARY KEY,
  singleton boolean NOT NULL DEFAULT true,
  status text NOT NULL CHECK (status IN ('connected', 'needs_reconnect')),
  external_account_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT calendar_connection_singleton UNIQUE (singleton)
);

CREATE TABLE meeting (
  id uuid PRIMARY KEY,
  project_id uuid,
  assignment_status text NOT NULL DEFAULT 'unassigned'
    CHECK (assignment_status IN ('unassigned', 'assigned', 'ignored')),
  calendar_event_id text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'google_meet' CHECK (platform IN ('google_meet')),
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  ended_at timestamptz,
  join_url text,
  bot_status text NOT NULL DEFAULT 'scheduled'
    CHECK (bot_status IN (
      'scheduled', 'joining', 'in_lobby', 'recording',
      'not_captured', 'completed', 'manual_upload'
    )),
  -- 'no_join_url' is this migration's own addition to the spec's six listed
  -- values (Edge case 8: no Meet join URL / phone dial-in) — the spec names
  -- no reason_code for that case, and since this table is new in this same
  -- migration there is no existing-schema cost to giving it one rather than
  -- overloading 'policy_rejected' (reserved for an actual host/platform
  -- join rejection). Flagged in the PR description.
  not_captured_reason text
    CHECK (not_captured_reason IS NULL OR not_captured_reason IN (
      'lobby_timeout', 'policy_rejected', 'consent_refused_discarded',
      'technical_error', 'event_cancelled', 'unassigned_at_start', 'no_join_url'
    )),
  consent_outcome text NOT NULL DEFAULT 'proceeding'
    CHECK (consent_outcome IN ('proceeding', 'refused_discarded')),
  language_hint text CHECK (language_hint IS NULL OR language_hint IN ('pl', 'en', 'mixed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meeting_not_captured_reason_required
    CHECK (bot_status <> 'not_captured' OR not_captured_reason IS NOT NULL),
  CONSTRAINT meeting_project_required_once_assigned
    CHECK (assignment_status <> 'assigned' OR project_id IS NOT NULL)
);

CREATE TABLE recording_consent (
  id uuid PRIMARY KEY,
  meeting_id uuid NOT NULL UNIQUE REFERENCES meeting (id),
  announcement_method text NOT NULL DEFAULT 'member_verbal'
    CHECK (announcement_method IN ('member_verbal')),
  objection_reported boolean NOT NULL DEFAULT false,
  objection_reported_by uuid,
  objection_reported_at timestamptz,
  objection_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recording_consent_objection_fields_required
    CHECK (
      objection_reported = false
      OR (objection_reported_by IS NOT NULL AND objection_reported_at IS NOT NULL)
    )
);

CREATE TABLE transcript (
  id uuid PRIMARY KEY,
  meeting_id uuid NOT NULL UNIQUE REFERENCES meeting (id),
  provider text NOT NULL CHECK (provider IN ('vexa', 'manual_upload')),
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  quality_flag text NOT NULL DEFAULT 'none' CHECK (quality_flag IN ('none', 'low_confidence')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE segment (
  id uuid PRIMARY KEY,
  transcript_id uuid NOT NULL REFERENCES transcript (id) ON DELETE CASCADE,
  speaker_label text,
  start_offset_ms integer NOT NULL,
  end_offset_ms integer NOT NULL,
  text text NOT NULL,
  source text NOT NULL CHECK (source IN ('bot', 'manual_upload')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX segment_transcript_id_idx ON segment (transcript_id);

-- Metadata-only by construction: this table has no column that could hold
-- Segment.text or RecordingConsent.objection_note. Application code must
-- never widen it to carry verbatim meeting content (see the discard cascade
-- in ConsentService and CODE_REVIEW.md).
CREATE TABLE audit_log_entry (
  id uuid PRIMARY KEY,
  meeting_id uuid NOT NULL REFERENCES meeting (id),
  event text NOT NULL CHECK (event IN ('meeting_discarded')),
  occurred_at timestamptz NOT NULL,
  reason_code text NOT NULL CHECK (reason_code IN ('owner_reported_objection')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_entry_meeting_id_idx ON audit_log_entry (meeting_id);

-- Down Migration

DROP TABLE IF EXISTS audit_log_entry;
DROP TABLE IF EXISTS segment;
DROP TABLE IF EXISTS transcript;
DROP TABLE IF EXISTS recording_consent;
DROP TABLE IF EXISTS meeting;
DROP TABLE IF EXISTS calendar_connection;
