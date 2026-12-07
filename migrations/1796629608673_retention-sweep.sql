-- Up Migration

-- F1c (Transcript & Recording Retention Sweep) reuses audit_log_entry from
-- the meeting-capture-consent migration but needs a second event/reason_code
-- pair for the sweep's own audit entries. The two CHECK constraints below
-- were created unnamed (inline on the column) in that migration, so Postgres
-- assigned them its default name, "<table>_<column>_check" — relied on here
-- to drop and replace them. (The pg-mem test harness cannot replay this: it
-- names inline CHECK constraints internally rather than matching Postgres's
-- default naming convention, so src/meetings/test-support/pg-mem-pool.ts
-- bakes the widened CHECK lists into the base schema for tests instead of
-- replaying this ALTER — see its own comment.)
ALTER TABLE audit_log_entry DROP CONSTRAINT audit_log_entry_event_check;
ALTER TABLE audit_log_entry ADD CONSTRAINT audit_log_entry_event_check
  CHECK (event IN ('meeting_discarded', 'retention_expired'));

ALTER TABLE audit_log_entry DROP CONSTRAINT audit_log_entry_reason_code_check;
ALTER TABLE audit_log_entry ADD CONSTRAINT audit_log_entry_reason_code_check
  CHECK (reason_code IN ('owner_reported_objection', 'retention_window_expired'));

-- Down Migration

ALTER TABLE audit_log_entry DROP CONSTRAINT audit_log_entry_reason_code_check;
ALTER TABLE audit_log_entry ADD CONSTRAINT audit_log_entry_reason_code_check
  CHECK (reason_code IN ('owner_reported_objection'));

ALTER TABLE audit_log_entry DROP CONSTRAINT audit_log_entry_event_check;
ALTER TABLE audit_log_entry ADD CONSTRAINT audit_log_entry_event_check
  CHECK (event IN ('meeting_discarded'));