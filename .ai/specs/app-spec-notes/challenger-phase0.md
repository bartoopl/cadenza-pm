# Challenger gate — Phase 0 (§1, §1.3, §1.4, §2, §3)

Execution: subagent (Agent tool, general-purpose, fresh context), run 2026-12-06.

## Verdict

10 CRITICAL, 11 WARNING, 6 OK. All CRITICAL fixed inline in the spec before Phase 1 started
(see "Resolution" column). WARNINGs: straightforward ones fixed inline; business-judgment ones
logged as new Open Questions (§10) or carried to Phase 1 as named edge cases.

## CRITICAL findings and resolutions

| # | Finding | Resolution |
|---|---------|-----------|
| 1 | `Meeting.consent_outcome` enum pre-decided Q15 (only `proceeding`/`refused_discarded`, no "silent" case, no host field) | Added `Workspace.consent_silence_policy` (select, default `implied_consent` = recommended Q15a), `RecordingConsent.is_host` (boolean), kept `consent_outcome` as `proceeding \| refused_discarded` but now explicitly *derived* from policy + responses, documented as re-derivable without a schema change if Q15 lands on (b)/(c) |
| 2 | `CapacityPlan` had no `id`, ambiguous persisted-vs-transient status | Made it an explicit persisted snapshot: added `id`, `created_at`; documented as audit/debug history, recomputed each scheduling pass |
| 3 | `committed_hours` summed a nonexistent estimate field | Added `Issue.estimate_hours` (optional, mirrored from Linear) + `Workspace.default_unestimated_issue_hours` fallback |
| 4 | No invariant stopped delegating to an unprovisioned Coding Agent | Added `Project.coding_agent_provisioned` (boolean) + invariant: no delegation to `coding_agent` unless true. Renamed `repo_access_enabled` → `brief_repo_context_enabled` to separate "Cadenza may read repo for brief hints" from "the agent is wired up to push code" |
| 5 | `is_client_facing` had no defined source of truth despite gating the auto-approval safety invariant | Documented: LLM proposes at extraction (defaults `true` when ambiguous), only a human can flip `true→false`, system never flips `false→true`; invariant re-checks the field at approval time |
| 6 | `merged_into_existing` status had no target field, undefined MVP referent | Added `ExtractedItem.merged_into_item_id`, scoped explicitly to intra-run/intra-queue duplicate merging (not the v2 cross-meeting Commitment concept) |
| 7 | Gmail reply-threading can't disambiguate which question in a batch was answered | Removed the automatic-threading claim; MVP "mark answered" is a manual per-question action by a Member reading the reply (matches Q12ii's "minimal" scope); automatic parsing is v2 |
| 8 | No triggering event for `meeting_summary` / `progress_report` | Added `ExtractionRunCompleted` → auto-drafts a `meeting_summary` OutboundMessage; documented `progress_report` as manually PM-triggered in MVP (v2: scheduled digest) |
| 9 | Missing events for lobby timeout, discard cascade, send, extraction-done (threatens K1 ≤ 1h target) | Added `ExtractionCompleted` (notifies Member — channel TBD in Phase 1 UI), `MeetingDiscarded` (audit trail for the GDPR cascade), `BotLobbyTimeout`, `PROpened`, `OutboundMessageSent` (starts K4 clock) |
| 10 | No resolution path for a speaker who is neither a Member nor an existing Client Contact | Added `provisional_contact` as a resolution target: first-time unknown speaker gets a provisional `ClientContact` stub (name only), confirmed/merged by a human; broadened the Unowned Queue concept to cover any item with an unresolved speaker, not just ownerless Action Items |

## WARNING findings — disposition

- Capacity glossary vs. two disjoint computations → reworded §1.3 entry to name both explicitly (fixed inline, no design change).
- `auto_mode_internal_only` misleading name → renamed to `Project.auto_mode_enabled` with the "never widened to client-facing" rule stated as an invariant, not implied by the field name (fixed inline).
- Review Gate enforcement locus unstated → added one line: enforcement is external (GitHub branch protection per `Playbook.review_gate_rule`); Cadenza only reads the resulting status (fixed inline, C7 + Playbook notes).
- WF4→WF5 handoff not event-backed → added `PROpened` event (fixed inline, see #9 above).
- "Queued with a reason" had no field → `CapacityPlan.delegation_blocked_reason` added (fixed inline, bundled with #2).
- ActionItem/IssueBrief/Issue as three aggregates with one shared lockstep guard — plausible over-split. Not fixed now: flagged as a note for the architect checkpoint (Phase 1/§4), not a Phase-0 business decision.
- Decision → Commitment fulfillment path incomplete for decisions with multiple/zero spawned Action Items — v2 scope; logged as Q-NB6 (new).
- "Always true" invariants conflated creation-time guarantees with ongoing referential ones (retention cascade intentionally breaks Evidence links) → reworded the invariants list to separate the two explicitly (fixed inline).
- SpeakerMapping collision risk for anonymous/no-email dial-in participants with a common display name → added rule: no-email signatures are low-confidence and never auto-reused across meetings; a human re-confirms every time (fixed inline).
- ACL gaps: Linear webhook idempotency/ordering, calendar reschedule/cancel after capture starts, partial/garbled transcript quality gate → not resolved now (these are Phase-1 edge-case material, not Phase-0 domain decisions); added a short "Carried to Phase 1" list in §1.4 so they aren't lost.
- `approved_at`/`approved_by` under `approval_mode = auto` unclear → documented: `approved_by` is null, `approved_at` is the system timestamp of the auto-approval evaluation (fixed inline).

## OK (no change)

Action Item vs. Issue split; WF2→WF3 boundary (`ItemApproved`); WF3→WF4 boundary (`IssueReady`);
kind-polymorphic ExtractedItem design; Unowned/Approval Queue as derived views, not persisted
entities; Coding Agent kept out of Cadenza's own identity system.
