-- Up Migration

-- Extraction & Approval Queue (F2), Phase 1a — the extraction pipeline only
-- (.ai/specs/2026-12-06-cadenza-extraction-approval-queue.md, Data Model +
-- Implementation Plan steps 1-5). The Approval Queue API/UI (ReviewItem,
-- ResolveUnowned, merge, ReopenItem, RetryExtraction, SetAutoMode — steps
-- 6-10) and Phase 2 Auto Mode are NOT built by this migration or the service
-- code that uses it; every row this phase ever writes has
-- status = 'pending_approval', approval_mode = 'manual', approved_by/
-- approved_at/merged_into_item_id = NULL. The columns/constraints below
-- still model the feature's full target shape (status transitions,
-- approval_mode legality, the merge invariant) so a later phase extends
-- behavior without a schema change — same spirit as `meeting.bot_status`
-- already including 'manual_upload' before Manual Transcript Upload shipped.

-- client / client_contact: minimal reference data this spec introduces
-- (Architecture: "out-of-scope management UI"). There is still no
-- Project->Client link anywhere in this codebase (the workspace-member-
-- project-foundation migration dropped Project.client_id as unspecced), so
-- SpeakerResolutionService (src/extraction/speaker-resolution.service.ts)
-- cannot know which real Client a first-seen external speaker belongs to.
-- Scope-bridging decision (flagged in the PR description, same spirit as
-- this repo's other "table/row doesn't exist yet" notes): every auto-created
-- Provisional Contact is filed under one lazily-created `client` row per
-- Workspace named 'Unknown' until Project/Client linkage ships and can
-- re-home them correctly. No uniqueness is enforced on `client.name` here —
-- that would wrongly block two real, differently-owned Clients that happen
-- to share a display name once real Client management ships.
CREATE TABLE client (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace (id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE client_contact (
  id uuid PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES client (id),
  name text NOT NULL,
  email text,
  provisional boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_contact_email_required_unless_provisional
    CHECK (provisional = true OR email IS NOT NULL)
);

-- "unique within Client when set" (Data Model) — a partial index so two
-- provisional contacts with email IS NULL never collide.
CREATE UNIQUE INDEX client_contact_client_id_email_unique
  ON client_contact (client_id, email) WHERE email IS NOT NULL;

-- speaker_mapping.resolves_to_id is deliberately a bare uuid with NO foreign
-- key: it is polymorphic (a member.id when resolves_to_type = 'member', a
-- client_contact.id otherwise) — Postgres has no native polymorphic FK,
-- and every write path (src/extraction/speaker-resolution.service.ts)
-- always derives it from a just-looked-up or just-created real row, never a
-- denormalized/unverified copy, so integrity is enforced in code, not here.
--
-- confirmed_by/confirmed_at are nullable here even though the spec's Data
-- Model marks both "required: yes" ("the human who confirmed this mapping
-- once"). Scope-bridging decision (flagged in the PR description): Phase 1a
-- only ever creates SpeakerMapping rows automatically, during extraction —
-- there is no human in the loop yet (ResolveUnowned/the Approval Queue UI
-- that would set these columns is step 7/Phase 1b, explicitly out of this
-- migration's scope). Every row this phase writes has both NULL; a future
-- migration can tighten these to NOT NULL once a real confirmation action
-- exists to populate them.
CREATE TABLE speaker_mapping (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace (id),
  speaker_signature text NOT NULL,
  signature_confidence text NOT NULL CHECK (signature_confidence IN ('email_matched', 'name_only')),
  resolves_to_type text NOT NULL CHECK (resolves_to_type IN ('member', 'client_contact', 'provisional_contact')),
  resolves_to_id uuid NOT NULL,
  confirmed_by uuid REFERENCES member (id),
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Lookup index for the "reuse an email_matched mapping" rule (Data Model /
-- Implementation step 3) — not a uniqueness constraint: a name_only
-- signature is written fresh every time by design (never reused without
-- re-confirmation, per the collision-risk note in the Data Model), so more
-- than one row can legitimately share (workspace_id, speaker_signature).
CREATE INDEX speaker_mapping_workspace_signature_idx
  ON speaker_mapping (workspace_id, speaker_signature, signature_confidence);

CREATE TABLE extraction_run (
  id uuid PRIMARY KEY,
  meeting_id uuid NOT NULL REFERENCES meeting (id),
  llm_provider text NOT NULL,
  llm_model text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX extraction_run_meeting_id_idx ON extraction_run (meeting_id);

-- extracted_item.project_id deliberately has NO foreign key to project(id),
-- for the identical reason BACKWARD_COMPATIBILITY.md documents for
-- meeting.project_id: this column is denormalized straight from
-- Meeting.project_id (Data Model: "denormalized from the Meeting for
-- querying"), which itself carries no FK because nothing in this codebase
-- creates a real `project` row yet (MeetingService.assignMeeting only
-- checks the playbook-lookup stand-in). Adding a FK here would just move
-- that same already-documented gap into a second table.
CREATE TABLE extracted_item (
  id uuid PRIMARY KEY,
  extraction_run_id uuid NOT NULL REFERENCES extraction_run (id),
  project_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('decision', 'action_item', 'client_question', 'risk')),
  summary_text text NOT NULL,
  llm_original_summary_text text NOT NULL,
  confidence real CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'approved', 'edited_approved', 'rejected', 'merged_into_existing')),
  merged_into_item_id uuid REFERENCES extracted_item (id),
  approval_mode text NOT NULL DEFAULT 'manual' CHECK (approval_mode IN ('manual', 'auto')),
  approved_by uuid REFERENCES member (id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- "status = merged_into_existing always carries a merged_into_item_id" (domain invariant).
  -- The companion half of that invariant — the target always shares
  -- extraction_run_id — is cross-row and belongs to the future ReviewItem
  -- write path (API Contracts: "rejected if merge_into targets an item from
  -- a different extraction_run_id"), not something a single-row CHECK can
  -- express; nothing in Phase 1a ever writes this status, so there is
  -- nothing yet to enforce it against.
  CONSTRAINT extracted_item_merge_requires_target
    CHECK (status <> 'merged_into_existing' OR merged_into_item_id IS NOT NULL),
  -- "approved_by required when approval_mode = manual [and approved]; always
  -- null when auto" (Data Model). Phase 1a never writes an approved status,
  -- so this is forward schema correctness, not something exercised yet.
  CONSTRAINT extracted_item_approved_by_matches_mode
    CHECK (
      status NOT IN ('approved', 'edited_approved')
      OR (approval_mode = 'manual' AND approved_by IS NOT NULL)
      OR (approval_mode = 'auto' AND approved_by IS NULL)
    )
);

CREATE INDEX extracted_item_extraction_run_id_idx ON extracted_item (extraction_run_id);
CREATE INDEX extracted_item_status_idx ON extracted_item (status);

-- "evidence_segment_ids: relation->Segment, Multi, min 1" (Data Model, X4).
-- The "min 1" half of that invariant is enforced in code before any
-- extracted_item row is written (ExtractionService discards a zero-evidence
-- candidate pre-insert) — a plain junction table cannot express a min-
-- cardinality constraint itself, so this table only carries the structural
-- (FK) half.
--
-- ON DELETE CASCADE on segment_id is this migration's resolution of a real
-- cross-feature interaction the retention-sweep spec already anticipated
-- and sanctioned: "a Segment a surviving ExtractedItem once cited can be
-- hard-deleted past the retention window... the only sanctioned case where
-- that Evidence reference is allowed to go stale" (App Spec X4 exception;
-- see .ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md Edge Case 6
-- / Implementation step 6, and the matching comment in
-- src/meetings/retention-sweep.service.ts, written before this table
-- existed to receive it). CASCADE here removes only the now-meaningless
-- evidence row when RetentionSweepService hard-deletes a Segment — it never
-- touches extracted_item itself, matching that spec's "the ExtractedItem
-- itself is untouched; only its evidence_segment_ids reference now points
-- at nothing" exactly. The alternative (no FK, or RESTRICT) was rejected:
-- RESTRICT would make the already-shipped retention sweep start failing
-- with a FK violation the first time it ever hits an extracted Segment —
-- a regression in previously-correct behavior, not an acceptable trade.
CREATE TABLE extracted_item_evidence (
  extracted_item_id uuid NOT NULL REFERENCES extracted_item (id) ON DELETE CASCADE,
  segment_id uuid NOT NULL REFERENCES segment (id) ON DELETE CASCADE,
  PRIMARY KEY (extracted_item_id, segment_id)
);

CREATE TABLE action_item (
  extracted_item_id uuid PRIMARY KEY REFERENCES extracted_item (id) ON DELETE CASCADE,
  owner_member_id uuid REFERENCES member (id),
  owner_resolution_status text NOT NULL CHECK (owner_resolution_status IN ('resolved', 'unowned')),
  is_client_facing boolean NOT NULL,
  -- No FK: the Issue table belongs to Agent-Ready Issue Creation (F3),
  -- not yet built — same forward-reference gap as project.playbook_id.
  resulting_issue_id uuid,
  CONSTRAINT action_item_owner_resolution_matches_owner
    CHECK ((owner_resolution_status = 'resolved') = (owner_member_id IS NOT NULL))
);

CREATE TABLE client_question (
  extracted_item_id uuid PRIMARY KEY REFERENCES extracted_item (id) ON DELETE CASCADE,
  client_contact_id uuid REFERENCES client_contact (id),
  answer_status text NOT NULL DEFAULT 'unanswered' CHECK (answer_status IN ('unanswered', 'answered')),
  answered_at timestamptz,
  sla_hours integer NOT NULL DEFAULT 48
);

CREATE TABLE risk (
  extracted_item_id uuid PRIMARY KEY REFERENCES extracted_item (id) ON DELETE CASCADE,
  severity text NOT NULL CHECK (severity IN ('low', 'medium', 'high'))
);

-- Decision has no dedicated extension table: its only kind-specific field,
-- spawned_action_item_ids, is "not populated by this spec... kept in the
-- schema for forward compatibility" (Data Model) — nothing anywhere in
-- Phase 1a (or any later phase this PR builds) ever writes it. The junction
-- table below exists so that forward compatibility is real schema, not a
-- promise in a comment, while adding no required column and no table that
-- would otherwise have zero non-key fields.
CREATE TABLE decision_spawned_action_item (
  decision_item_id uuid NOT NULL REFERENCES extracted_item (id) ON DELETE CASCADE,
  action_item_id uuid NOT NULL REFERENCES extracted_item (id) ON DELETE CASCADE,
  PRIMARY KEY (decision_item_id, action_item_id)
);

-- Down Migration

DROP TABLE IF EXISTS decision_spawned_action_item;
DROP TABLE IF EXISTS risk;
DROP TABLE IF EXISTS client_question;
DROP TABLE IF EXISTS action_item;
DROP TABLE IF EXISTS extracted_item_evidence;
DROP TABLE IF EXISTS extracted_item;
DROP TABLE IF EXISTS extraction_run;
DROP TABLE IF EXISTS speaker_mapping;
DROP TABLE IF EXISTS client_contact;
DROP TABLE IF EXISTS client;
