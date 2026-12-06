# Capacity-Aware Auto-Delegation

- Date: 2026-12-06
- Category: feature
- Priority signal: high — Phase 2 of §7, P1 (demoted from P0 at architect checkpoint #1 because
  Phase 1's manual-assignment workaround is fully viable); a fast-follow, not a blocker.
- Risk signal: medium — two open, non-blocking questions touch this feature directly: Q-NB11 (a
  low-probability TOCTOU race between two different Issues, explicitly not worth building a guard
  for at MVP's `agent_slot_limit = 1` scale) and Q-NB14 #4 (architect checkpoint #2's unconfirmed
  finding that Cyrus's own Linear-Agent-SDK polling loop may already self-throttle, which could
  make part of this feature's concurrency gate redundant — worth a cheap spike before building).
- Routing: om-spec-writing "Capacity-Aware Auto-Delegation for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-capacity-aware-delegation.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C3, C5 Cyrus), §1.4 (`CapacityPlan`),
  §3 WF4, §4 WF4, §5 US-4.1–4.2, §7 Phase 2

## Problem

Even with Agent-Ready Issue Creation (F3) producing a Ready Issue, someone still has to decide
whether to hand it to the coding agent right now, and notice when it can't be. This feature
auto-delegates internal, non-client-facing Ready Issues within the agent's concurrency limit, and
surfaces anything blocked (over capacity, client-facing, or not provisioned) with the specific
reason in a Needs-Your-Call queue. ROI: removes the owner's last manual touch on an internal Ready
Issue, and gives K2 (agent no-rework rate) a clean, schedule-unconfounded sample.

## Agreed direction

In scope:
- **US-4.1** Auto-delegate within capacity (rung 5 for the concurrency-count gate — re-scored at
  architect checkpoint #1 from a full hour-based scheduling engine down to a simple count-check,
  since MVP is 1 human + 1 agent; rung 1–2 for the actual delegation write, a thin wrapper over a
  native Linear mutation). Happy: agent has a free slot, auto-delegated the moment `IssueReady`
  fires. Alternate: client-facing Issue — never auto-delegated regardless of capacity, always
  lands in Needs Your Call. Failure: agent at capacity — shows `delegation_blocked_reason =
  over_capacity`, re-evaluated automatically on the next `PRMerged`/`PRClosedWithoutMerge`, never
  needs a manual retry.
- **US-4.2** Resolve a blocked delegation from Needs Your Call (rung 5, new — no block surfaces a
  "blocked and why" queue). Happy: owner manually delegates a client-facing Issue anyway (their
  call — the auto-gate only ever blocks *automatic* delegation). Alternate: Project not
  agent-provisioned — owner assigns a human instead. Failure: owner tries to delegate to the
  agent on a non-provisioned Project — blocked by the `coding_agent_provisioned` invariant with a
  clear message.

Rejected: the full calendar/hour-based capacity engine (working hours minus calendar events,
estimate-to-hours conversion) — right-sized away at architect checkpoint #1; it stays in the
domain model for a future multi-developer v2, but nothing in this feature should build it. Also
rejected (pending the spike): a DB-level atomic increment guarding the two-different-Issues
near-simultaneous race (Q-NB11) — not worth building at MVP's single-agent-slot scale.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity | `owner` configures/resolves; the Coding Agent is not a Cadenza identity, routed purely through Linear's assignee mechanism (§2) |
| Entity fields | `CapacityPlan` — §1.4; note it models two **distinct** computations under one name (Member hours vs. agent slot count) — don't conflate them |
| Idempotent delegation (Cross-Story Impact Matrix fix) | `Issue.delegated_at` is set at most once — first-write-wins; a concurrent manual+auto attempt is a no-op with a UI notice, never a double-assignment |
| **Open, not blocking (Q-NB11)** | A DB-atomic-increment guard for the two-*different*-Issues TOCTOU race was deliberately **not** built — revisit only if `agent_slot_limit` ever exceeds 1 |
| **Open, not blocking (Q-NB14 #4)** | Does Cyrus's own polling/session loop already self-throttle parallelism? If confirmed yes, this feature's concurrency-count gate may only need to bound `daily_review_capacity`, not a separate agent-slot count — spike this before finalizing the gate's design, don't assume either answer |

## Non-goals

- The full multi-developer, hour-based capacity engine — explicitly deferred to v2; don't build
  it speculatively even though the domain model carries the fields for it
- Deciding Review Gate mode or merging PRs — that's PR Loop to Gated Merge (F4)

## Affected areas

- §4.5 module: Scheduler/Capacity (thin — behind `TrackerAdapter`)
- §3.5 page: Needs-Your-Call queue
- Upstream dependency: Linear issue-update mutation (C3); Cyrus's actual concurrency behavior
  (Q-NB14 #4, unconfirmed — spike before locking this feature's gate design)
