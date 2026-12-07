-- Up Migration

-- Workspace/Member/Project schema foundation. The App Spec
-- (.ai/specs/2026-12-06-app-spec-cadenza.md, section 1.4 "Domain Model")
-- fully defines these three aggregates; no shipped or specced feature
-- creates them yet, and every remaining spec assumes they exist. This
-- migration builds only the minimal subset needed to unblock that — schema
-- only, no seed row, no CRUD endpoints, no business logic. Trimmed from the
-- App Spec's full field lists, same scope-reduction spirit as
-- calendar_connection's singleton-row precedent in
-- migrations/1796595314322_meeting-capture-consent.sql:
--
-- Workspace: dropped plan, default_language, auto_mode_enabled,
--   consent_silence_policy, default_unestimated_issue_hours,
--   transcript_quality_min_coverage_pct, agent_reviewer_capability_enabled,
--   meeting_unassigned_grace_minutes, retention_days_transcripts,
--   retention_days_recordings, gmail_bounce_watch_history_id,
--   gmail_bounce_watch_expires_at — every one belongs to a feature that
--   hasn't shipped (capacity planning, extraction, client comms, the
--   Playbook/review-gate system, retention — which already modeled its own
--   retention window as a global env var instead, see
--   migrations/1796629608673_retention-sweep.sql). Kept only `name` and the
--   `singleton` marker; single-tenant MVP, exactly one row ever, mirrors
--   calendar_connection exactly. Multi-Workspace is real future scope, not
--   built here.
-- Member: dropped calendar_connection_id, working_hours, tracker_user_id,
--   daily_review_capacity, project_scope — all belong to Capacity-Aware
--   Delegation and the Google Calendar integration, neither built yet. Kept
--   only the identity fields (name, email, role, active) a future
--   onboarding flow needs on day one.
-- Project: dropped client_id, tracker_project_id, brief_repo_context_enabled,
--   repo_url, coding_agent_provisioned, auto_mode_enabled,
--   coding_agent_parallel_limit — all belong to Client, delegation, and
--   agent-provisioning features that haven't shipped. Kept `playbook_id` as
--   a bare nullable uuid with NO foreign key: the Playbook table itself
--   doesn't exist yet either (Project/Playbook Setup spec, not yet built) —
--   its own forward-reference gap, independent of the trims above. Kept
--   `status` since Meeting's assignment flow needs *some* notion of an
--   active vs archived Project once a real lookup replaces the
--   src/meetings/playbook-lookup.ts stand-in.
--
-- Seeding the first Workspace/Member/Project row is explicitly NOT this
-- migration's job: Seed & Demo Data
-- (.ai/specs/2026-12-06-cadenza-seed-demo-data.md) owns creating the first
-- Workspace row per its own precondition logic.
CREATE TABLE workspace (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  singleton boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_singleton UNIQUE (singleton)
);

CREATE TABLE member (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace (id),
  name text NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'developer')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_workspace_email_unique UNIQUE (workspace_id, email)
);

CREATE TABLE project (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace (id),
  name text NOT NULL,
  -- No FK: the Playbook table doesn't exist yet (Project/Playbook Setup
  -- spec, not yet built) — add the FK once that table ships.
  playbook_id uuid,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- meeting.project_id is deliberately NOT given a foreign key here, even
-- though Project now exists. Verified directly against a real Postgres
-- instance: MeetingService.assignMeeting (src/meetings/meeting.service.ts)
-- writes meeting.project_id after checking only the playbook-lookup
-- stand-in, never a real Project row — and nothing anywhere in this
-- codebase yet creates one (Project/Playbook Setup, which owns that CRUD,
-- hasn't shipped). Adding the FK makes every already-shipped AssignMeeting
-- call (F1a) fail with a foreign-key violation in any real deployment,
-- surfaced as an unhelpful generic 500 — confirmed by reproducing it live.
-- The in-memory pg-mem test harness doesn't enforce FKs the same way
-- (see pg-mem-pool.ts's own comment), so the existing test suite passing
-- does not catch this; only a real-Postgres check does. Add this
-- constraint in a later migration once Project/Playbook Setup (or
-- whatever ships Project CRUD first) actually creates rows.

-- Down Migration

DROP TABLE project;
DROP TABLE member;
DROP TABLE workspace;
