# Transcript & Recording Retention Sweep

Extends: `.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md` (owns the `Meeting`/
`Transcript`/`Segment` schema and the delete-cascade/audit pattern this spec reuses)

## 📝 TLDR

A scheduled job permanently deletes `Transcript`/`Segment` rows (and anything that depends on
them) once they pass the Workspace's configured retention window, so Cadenza never holds meeting
content longer than GDPR allows. Split out of Meeting Capture & Consent at review: this is a
time-triggered data-lifecycle control, not a consent mechanism, and functions independently of
how a Transcript was produced (bot capture or manual upload) — it only needs Transcript rows to
exist.

## 📝 Problem Statement

The App Spec (§1.4) specifies `Workspace.retention_days_transcripts` (default 90 days) and a
"documented exception" invariant: a Segment a surviving `ExtractedItem` once cited can be
hard-deleted past the retention window, and this is the **only** sanctioned case where that
Evidence reference is allowed to go stale (GDPR deletion wins over domain-model purity). This
invariant existed since the App Spec's first draft but had no owning mechanism, no story, and no
gap-matrix line until a later challenger gate caught the gap — Cadenza cannot honestly claim
GDPR-grade retention without actually running this sweep.

## 📝 Proposed Solution

A daily scheduled job queries for `Transcript` rows older than their Workspace's
`retention_days_transcripts`, and runs the **same** delete-cascade/audit pattern Meeting Capture
& Consent's discard action uses (hard-delete `Transcript`/`Segment`, write a metadata-only
`AuditLogEntry` — never verbatim content) — time-triggered instead of owner-triggered. No new
deletion logic is invented; this spec is an orchestration layer over an existing mechanism.

**Idempotency is the one real engineering risk here.** A sweep interrupted mid-batch (process
restart, deploy, crash) must be safely re-runnable: it must never re-process an already-deleted
Transcript (a no-op, not an error) and must never leave one half-deleted (some Segments gone,
some not) if interrupted between individual row deletes within one Transcript's cascade.

## 📝 Architecture

`RetentionSweepService`, invoked on a schedule (daily), queries across all Workspaces for
Transcripts past their own `retention_days_transcripts`, and calls the same cascade primitive the
parent spec's `ConsentService.discard()` uses — refactored, if needed, into a shared
`TranscriptDeletionService` both specs' services call, rather than duplicated logic. No external
adapter is involved; this is entirely internal orchestration.

## 📝 Data Model

No new entities beyond what the parent spec already defines (`Meeting`, `Transcript`, `Segment`,
`AuditLogEntry`). This spec adds one new `AuditLogEntry.event` value:

| Field | Value | Notes |
|---|---|---|
| `AuditLogEntry.event` | `retention_expired` (new, alongside the parent spec's `meeting_discarded`) | same metadata-only shape — `meeting_id`, `occurred_at`, no content fields |

**Sensitive data:** this spec exists specifically to bound how long sensitive content
(`Segment.text`) is retained — it is itself the GDPR control, not a feature that introduces new
sensitive-data risk.

## 📝 API Contracts

No owner-facing API. Internal only:
- `RetentionSweepService.run(as_of: datetime)` — the scheduled entry point; takes an explicit
  `as_of` parameter (rather than always using "now") specifically so the idempotency tests below
  can be run deterministically without waiting for real time to pass.

## 📝 UI/UX

None. This is a background job with no owner-facing surface in MVP beyond the audit trail
remaining visible wherever Meeting Capture & Consent's audit entries are already shown (if any
UI surfaces those at all — out of scope here if it doesn't).

## 📝 Edge Cases & Failure Scenarios

1. **The sweep is interrupted partway through a single Transcript's cascade** (process crash
   between deleting some but not all of its Segments). Re-running the sweep must finish that
   Transcript's deletion, not skip it because a "sweep already ran today" flag was set
   prematurely, and not error out because some Segments are already gone.
2. **The sweep is interrupted between processing one Transcript and the next in the same batch.**
   Re-running must pick up exactly where it left off — Transcripts already fully deleted are a
   no-op on the next run, not re-queried-and-errored.
3. **A Transcript to be deleted still has an `ExtractedItem` (from Extraction & Approval Queue,
   a separate feature) citing one of its Segments as Evidence.** Delete anyway — this is the
   App Spec's documented, sanctioned exception. The `ExtractedItem` itself is untouched; only its
   `evidence_segment_ids` reference now points at nothing, which is the one case the domain model
   explicitly allows.
4. **`retention_days_transcripts` is misconfigured** (unset, zero, or an unreasonably large
   value). This spec does not define Workspace-level validation for that field — if no bound
   exists elsewhere, the sweep should treat an unset value as "do not run for this Workspace"
   (fail safe, never delete on an absent configuration) rather than defaulting silently to
   immediate deletion.
5. **Two sweep runs overlap** (e.g. the schedule fires again before a long-running previous sweep
   finishes). Must not run concurrently against the same Workspace — a lock or a "sweep in
   progress" marker per Workspace prevents a double-processing race, distinct from the
   interruption-recovery case above (this is about preventing concurrent runs, not resuming one).

## 📝 Risks & Impact Review

- **Hard-to-reverse:** identical to the parent spec's discard cascade — this is an irreversible
  hard delete by design. No soft-delete, no undo.
- **This is the feature that makes the App Spec's GDPR claim true or false.** If this sweep
  doesn't ship, or ships but silently fails to run, Cadenza's stated retention guarantee is
  false in production regardless of what the domain model says on paper. Treat its own
  monitoring/alerting (is the sweep actually running on schedule, across every Workspace) as
  part of this spec's acceptance bar, not an afterthought.
- **Compatibility:** no existing contract to break (greenfield); depends only on the parent
  spec's schema and cascade primitive staying stable.

## 📋 Phasing

Single phase — this is a small, self-contained orchestration layer.

## 📋 Implementation Plan

1. **Scheduled query.** Daily job finds Transcripts past their Workspace's
   `retention_days_transcripts`, skipping Workspaces with that value unset (fail safe). Test: a
   Transcript past its window is selected; one within it is not; a Workspace with no configured
   value selects nothing.
2. **Reuse the cascade primitive.** Call the same hard-delete + metadata-only `AuditLogEntry`
   logic the parent spec's discard action uses, with `event = retention_expired`. Test: running
   the sweep against a selected Transcript leaves no Transcript/Segment rows and exactly one new
   `AuditLogEntry` with no content fields.
3. **Idempotency across a mid-batch interruption.** Simulate a crash between two Transcripts in
   one batch; re-running completes the remaining ones without re-touching the already-deleted
   one. Test: before/after row counts match exactly what a single uninterrupted run would have
   produced — no duplicates, no skips, no partial rows.
4. **Idempotency within one Transcript's cascade.** Simulate a crash mid-cascade (some Segments
   deleted, some not, for the same Transcript). Re-running finishes that Transcript's deletion
   cleanly. Test: after recovery, zero Segments remain for that Transcript and exactly one
   `AuditLogEntry` exists for it (not one per retry attempt).
5. **Concurrent-run guard.** A second sweep invocation while one is still running against the
   same Workspace is a no-op (or queues, not double-processes). Test: triggering two overlapping
   runs against the same Workspace produces the same end state as one run, never duplicate
   deletions or duplicate audit entries.
6. **The sanctioned Evidence-staleness exception.** Deleting a Transcript whose Segment is cited
   by a surviving `ExtractedItem` succeeds and leaves that item's `evidence_segment_ids` pointing
   at nothing, without erroring or blocking the deletion. Test: the deletion completes; the
   `ExtractedItem` row is untouched; its Evidence reference is now dangling, as intended.
