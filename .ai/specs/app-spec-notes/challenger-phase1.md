# Challenger gate — Phase 1 (§3 Workflows WF1–WF7)

Execution: subagent (Agent tool, general-purpose, fresh context), run 2026-12-06, after Phase 0's
challenger gate and fixes were already applied (see `challenger-phase0.md`).

## Verdict

5 CRITICAL, 9 WARNING, 7 OK. All CRITICAL fixed inline. WARNINGs: fixed inline where cheap;
one (`is_client_facing` double duty) logged as **Q-NB7** (§10) — a business-judgment call with no
urgency in a single-user MVP, not invented away.

## CRITICAL findings and resolutions

| # | Finding | Resolution |
|---|---------|-----------|
| 1 | `CapacityPlan.delegation_blocked_reason` lived on a per-subject/per-period snapshot but WF4 needed a per-**Issue** reason (two Issues for the same agent, same period, can block for different reasons — one row can't hold both) | Moved to `Issue.delegation_blocked_reason`; `CapacityPlan` keeps only aggregate capacity fields |
| 2 | `Transcript.quality_flag = low_confidence` referenced "a configured %" with no field to hold it | Added `Workspace.transcript_quality_min_coverage_pct` (default 70.0) |
| 3 | **True dead end:** a Meeting never assigned to a Project before `scheduled_start` had no exit — no event, no `not_captured` transition, no notification, contradicting WF1's own "never silently in-between" boundary | Added `Workspace.meeting_unassigned_grace_minutes` (default 10), new `not_captured_reason = unassigned_at_start`, new event `MeetingAssignmentTimedOut`, new WF1 edge case 6 |
| 4 | WF5's `ci_plus_agent_reviewer` deadlock was only guarded by a UI promise ("gray out the option"), not a domain invariant — any other write path could still persist it | Added `Workspace.agent_reviewer_capability_enabled` (default `false`) and a hard domain invariant on `Playbook.review_gate_rule`: the deadlocking value can't be persisted through any path until the capability exists |
| 5 | Phase 0's "carried to Phase 1" calendar-reschedule gap was only half-delivered — WF1 covered cancellation, not reschedule | Added WF1 edge case 7, new event `MeetingRescheduled` |

## WARNING findings — disposition

- `is_client_facing` reused for both auto-approval and auto-delegation gating → acknowledged as a
  deliberate, justified-for-MVP reuse; logged as **Q-NB7** rather than forced into a new field
  with no current need.
- `dor_not_ready`/`owner_unresolved` in `Issue.delegation_blocked_reason` looked unreachable given
  upstream invariants → clarified inline: they cover a Member/Playbook change *after* approval
  invalidating a previously-resolved state before delegation actually runs — not dead values.
- Naming drift: `repo_not_provisioned` actually tracked `coding_agent_provisioned`, not repo
  access → renamed to `agent_not_provisioned`.
- `PRMerged`/`PRClosedWithoutMerge`'s CapacityPlan-recompute side effect was implied, not named →
  both event rows in §1.4 now say so explicitly.
- `merged_into_item_id`'s "same extraction run" scoping was prose only, no schema guard → added to
  the creation-time invariants list.
- WF2 never referenced `Transcript.quality_flag` despite Phase 0 assigning it that responsibility
  → added to WF2's journey and a new edge case 6.
- The "needs your call" queue (WF4) had no Ubiquitous Language entry → added to §1.3.
- WF3 edge case 5 (Linear API down at Issue-creation) was a soft dead end — no field distinguished
  "stuck" from "normal ready" → added `IssueBrief.tracker_sync_status`.
- §2's "developer → assigned Projects" had no backing field on `Member` → added
  `Member.project_scope`.

## OK (no change)

`PRClosedWithoutMerge` was genuinely present in §1.4, not just WF5 prose; the recipient-email
invariant, `brief_repo_context_enabled` invariant, and `agent_slot_limit` formula are all
enforceable against existing fields; the merged-ActionItem-dangling-Commitment scenario doesn't
currently occur (contingent on the same-run scoping now being a real invariant, not just prose);
WF6's manual "mark answered" has an adequate data path via `source_item_ids`; WF2→WF3 and WF3→WF4
boundaries remain clean.
