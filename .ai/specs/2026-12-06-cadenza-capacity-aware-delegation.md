# Capacity-Aware Auto-Delegation

Extends: .ai/specs/2026-12-06-cadenza-project-playbook-setup.md — reuses the `/projects/:id`
Project-settings page to add capacity/provisioning fields; does not modify that spec's own Playbook
CRUD scope.

## 📝 TLDR

A Ready Issue (`IssueReady`, from Agent-Ready Issue Creation / F3) today has no one deciding whether
to hand it to Cyrus right now — nothing auto-delegates it, and nothing tells the owner when it
can't be. This feature adds the capacity gate (a concurrency-count check, not a calendar engine —
right-sized at the App Spec's own architect checkpoint #1) that auto-delegates internal Ready
Issues within the agent's slot limit, and a Needs-Your-Call queue surfacing anything blocked with
the specific reason.

**No Open Questions gate.** US-4.1 (auto-delegate) and US-4.2 (resolve a block from Needs Your
Call) fail the independence test the same way F5's two stories did, just in the other direction:
splitting them would leave US-4.1 producing block states nothing ever surfaces, and US-4.2 with
nothing to show — the App Spec's own Phase 2 cost estimate (6 commits) already treats them as one
unit. Every other named unknown (the idempotent-delegation race, the TOCTOU race, the capacity
model's MVP-vs-v2 split) is already resolved in §1.4/§7; see Risks for the two genuinely open,
non-blocking items this spec carries forward rather than resolves.

**A scope gap found while writing this spec, not previously decided:** the gate's two inputs —
`Project.coding_agent_parallel_limit`/`coding_agent_provisioned` and `Member.daily_review_capacity`
— have no settings UI anywhere in the specs written so far (confirmed: neither
`2026-12-06-cadenza-project-playbook-setup.md` nor any other written spec touches these fields,
though the App Spec's own Custom Pages table already earmarks "capacity" on `/projects/:id`). Unlike
F3's Playbook-CRUD gap, this one has zero relation to any other feature's subject — it's this
feature's own configuration — so it's built here, inline, as a small addition to the existing
`/projects/:id` page plus one new field on the existing `/settings` page, not split into a new spec.

## 📝 Problem Statement

Even with a Ready Issue in hand, someone still has to open Linear and assign it, or notice it can't
be assigned yet. Every Ready Issue today needs that manual touch regardless of whether the agent
has a free slot — removing it is this feature's entire value, and ROI is explicit: a clean,
schedule-unconfounded sample for K2 (agent no-rework rate), since delegation no longer waits on the
owner's calendar.

## 📝 Proposed Solution

A scheduler subscribes to three domain events — `IssueReady`, `PRMerged`, `IssueAbandoned` (fired
by PR Loop to Gated Merge's `PRClosedWithoutMerge` reaction, per that spec's own note that "F6's own
spec is responsible for subscribing to it, not poll") — and evaluates one Issue (on `IssueReady`) or
sweeps every `over_capacity`-blocked Issue in the affected Project oldest-first (on `PRMerged`/
`IssueAbandoned`, since a freed slot can unblock more than one queued Issue) through the same gate:

1. **Re-validate readiness at evaluation time, not at event time.** Re-read
   `IssueBrief.dor_status` and the source `ActionItem`'s `owner_resolution_status` fresh — not
   trusted from whenever the triggering event fired — since a `PRMerged`-driven re-evaluation of a
   previously-queued Issue can happen an arbitrary amount of time after its own `IssueReady`.
   Not ready → `dor_not_ready`; owner unresolved → `owner_unresolved`.
2. **Client-facing check.** Source `ActionItem.is_client_facing = true` → always
   `pending_manual_review`, regardless of capacity — the non-negotiable human-in-the-loop boundary;
   never re-evaluated by a capacity change, since capacity was never what blocked it.
3. **Provisioning check.** `Project.coding_agent_provisioned = false` → `agent_not_provisioned`.
4. **Capacity check.** `agent_slot_limit = min(Project.coding_agent_parallel_limit,
   Member.daily_review_capacity)` (MVP's single owner — see Data Model) compared against
   `open_delegated_issue_count` (open Issues with `assignee_type = coding_agent` in this Project).
   At or over → `over_capacity`.
5. **Delegate.** Everything passes → `CodingAgentAdapter` resolves the Coding Agent's Linear
   assignee id for this Project, `TrackerAdapter` performs the native Linear assignment,
   `Issue.assignee_type/assignee_id/delegated_at` are set (first-write-wins, idempotent against a
   concurrent manual delegation from Needs Your Call), `IssueDelegated` fires.

**Why re-validate instead of trusting the event (step 1):** `dor_not_ready` and `owner_unresolved`
are both named in the App Spec's `delegation_blocked_reason` enum with the explicit note "not dead
values" — covering a Playbook or ownership state changing *after* approval, before delegation
actually runs. Under every spec written so far, neither condition is actually reachable (Agent-Ready
Issue Creation's `UpdatePlaybook` never retroactively revisits an already-`ready` brief, and F2's
approval gate requires a resolved owner before `ItemApproved` can fire at all) — but the re-check is
two cheap reads, costs nothing extra to run defensively, and stops being silently wrong the moment a
future spec *does* introduce a path back to either state. Documented here plainly rather than built
around a scenario that doesn't yet exist, or silently dropped from an enum the App Spec insists is
load-bearing.

## 📝 Architecture

```
IssueReady ──────────────┐
PRMerged ─────────────┐  │
IssueAbandoned ────────┼──┼──▶ Scheduler.evaluate(issue_id)
                       │  │         │
                       │  │         ├─ re-validate DoR/owner (fresh read)
                       │  │         ├─ client-facing? ──────────▶ pending_manual_review
                       │  │         ├─ not provisioned? ────────▶ agent_not_provisioned
                       │  │         ├─ over agent_slot_limit? ──▶ over_capacity
                       │  │         └─ else ─▶ CodingAgentAdapter.resolveAssignee()
                       │  │                    → TrackerAdapter.assignIssue()
                       │  │                    → Issue.assignee_type/assignee_id/delegated_at set
                       │  │                    → IssueDelegated fires
                       │  └─ (slot freed) sweep Project's over_capacity queue, oldest IssueReady first
                       └─ (slot freed), same sweep
Every evaluation writes one CapacityPlan row (audit snapshot, win or block)
```

This feature owns the only new domain logic in WF4 (the concurrency-count gate, re-scored from a
full hour-based engine at architect checkpoint #1 — see §1.4's MVP-vs-v2 note) — the actual
delegation write is a thin pass-through to two already-sanctioned adapters, same pattern as WF5's PR
mirroring. No new adapter, no new external capability.

## 📝 Data Model

**Issue** (extends App Spec §1.4 — fields this spec writes; owned here per Agent-Ready Issue
Creation's own note, "left at schema defaults for F6 to populate")
| Field | Written by this spec |
|---|---|
| assignee_type | `coding_agent` on successful delegation; stays `null` while blocked |
| assignee_id | the Coding Agent's Linear user id, mirrored back from `TrackerAdapter.assignIssue`'s response — not generated or stored by this spec itself (§2: Coding Agent is not a Cadenza identity) |
| delegation_blocked_reason | one of `over_capacity`, `dor_not_ready`, `owner_unresolved`, `agent_not_provisioned`, `pending_manual_review`, or `none` once delegated |
| delegated_at | set exactly once, first-write-wins — the idempotency guard against a concurrent manual delegation from Needs Your Call (US-4.2) racing this spec's own auto-delegation |

**CapacityPlan** (new entity, first written by this spec — schema already defined in App Spec §1.4)
| Field | This spec's usage |
|---|---|
| subject_type | always `coding_agent` — this spec never writes a `member`-subject row (that's v2 multi-developer scheduling, out of scope here per the brief's own non-goal) |
| subject_id | `Project.id` — `agent_slot_limit`/`open_delegated_issue_count` are scoped per-Project (App Spec §1.4), not per-Workspace |
| period_start / period_end | both set to the evaluation instant — this is a point-in-time concurrency snapshot, not a real calendar period; MVP has no period-based scheduling to bound them by |
| available_hours | left `null` — Coding-Agent-subject rows never populate this (schema's own note) |
| committed_hours | computed cheaply as `sum(Issue.estimate_hours, falling back to Workspace.default_unestimated_issue_hours per Issue)` over open delegated Issues — satisfies the field's own `required` constraint without building the full calendar-hour engine (that's `available_hours`, deferred to v2); kept only for the audit trail's completeness, never read by the gate itself |
| agent_slot_limit / open_delegated_issue_count | the two values the gate actually compares — see Proposed Solution step 4 |

**Project** (extends App Spec §1.4 — no new fields; this spec adds the settings UI for two
already-modeled fields with no prior editing surface)
- `coding_agent_parallel_limit`, `coding_agent_provisioned` — editable on `/projects/:id`
  (Project Playbook Setup's page, additive section — see TLDR).

**Member** (extends App Spec §1.4 — no new fields; same gap)
- `daily_review_capacity` — editable on `/settings`. MVP has exactly one Member (the `owner`, Q5),
  so "the Member's capacity" is unambiguous; this spec does not build per-Member capacity
  management for `developer` (v2) — the field already exists for that, this spec just doesn't wire
  a multi-Member UI to it.

### Domain invariants

- `assignee_type = coding_agent` is only legal when `Project.coding_agent_provisioned = true` —
  re-checked on every evaluation (step 3), not assumed from a Project's state at some earlier time.
- `Issue.delegated_at` is set at most once — concurrent auto- and manual-delegation attempts on the
  same Issue never produce a double-assignment (first-write-wins, a UI notice on the losing side,
  never a second Linear mutation).
- An Issue whose source `ActionItem.is_client_facing = true` is never auto-delegated regardless of
  `agent_slot_limit` — the capacity gate is never consulted for this path at all (step 2 runs before
  step 4, and a block from step 2 is never re-evaluated by a capacity change).

## 📝 API Contracts

- `Scheduler.evaluate(issue_id) → void` — internal, triggered by `IssueReady`. Runs the five-step
  check above; writes one `CapacityPlan` row and the resulting `Issue` fields.
- `Scheduler.sweepProject(project_id) → void` — internal, triggered by `PRMerged`/`IssueAbandoned`.
  Re-runs `evaluate` for every Issue in `project_id` with `delegation_blocked_reason = over_capacity`,
  oldest `IssueReady` timestamp first, stopping as soon as `open_delegated_issue_count` reaches
  `agent_slot_limit` again (a freed slot can unblock more than one queued Issue if several were
  waiting and capacity allows).
- `ResolveDelegation(issue_id, decision: delegate_to_agent | assign_member, assignee_id?) → Issue`
  — owner-only, called from Needs Your Call (US-4.2). `delegate_to_agent` re-runs only the
  provisioning invariant (not the capacity gate — this is a manual override of the auto-gate, by
  design, same as the Proposed Solution's step-2 framing); rejected with a clear message if
  `Project.coding_agent_provisioned = false`. `assign_member` sets `assignee_type = member`,
  `assignee_id` to the chosen Member, clears `delegation_blocked_reason`.
- `UpdateCapacitySettings(project_id?, member_id?, …fields) → void` — owner-only; writes
  `coding_agent_parallel_limit`/`coding_agent_provisioned` (Project) or `daily_review_capacity`
  (Member). No legality invariant beyond non-negative integers — unlike Playbook's
  `review_gate_rule` check, nothing here can reach an illegal combination.

## 📝 UI/UX

- **Needs Your Call** (`/delegation`, already named in the App Spec's own Custom Pages table): one
  row per Issue with `delegation_blocked_reason ≠ none`, the specific reason shown as text (never a
  raw enum value), and the two actions from `ResolveDelegation` inline. A Project-not-provisioned
  row's "delegate to agent" action is disabled with the invariant's message, not merely failing
  after the click.
- **Project settings** (`/projects/:id`, additive section on Project Playbook Setup's existing
  page): `coding_agent_parallel_limit` (integer input), `coding_agent_provisioned` (toggle, with a
  note that this only reflects Cyrus actually being wired up — flipping it here doesn't wire Cyrus
  up itself, C5 is docs-only/native).
- **Settings** (`/settings`, additive field on the existing Integrations & Policies page):
  `daily_review_capacity`, with the "set to 0 for away" convention (WF4 edge case 4) stated inline,
  not left for the owner to discover from behavior alone.
- **Dashboard widget** (already named in the App Spec's own Dashboard Widgets table, "Agent
  Activity"): this spec is what populates it — issues currently delegated vs. `daily_review_capacity`
  — no new widget, just the first spec to have real data for an existing one.

## 📝 Edge Cases & Failure Scenarios

1. **The agent is already at `coding_agent_parallel_limit`.** `over_capacity`, re-evaluated
   automatically on the next `PRMerged`/`IssueAbandoned` for that Project — the owner never retries
   manually (WF4 edge case 1).
2. **`daily_review_capacity` is already consumed by open agent PRs even though a parallel-session
   slot is technically free.** `agent_slot_limit = min(...)` of both already prevents this by
   construction — the gate reads the minimum, never either value alone (WF4 edge case 2).
3. **`Project.coding_agent_provisioned = false`.** Never auto-delegated, always proposed for manual
   assignment — `agent_not_provisioned` in Needs Your Call (WF4 edge case 3).
4. **The owner goes on PTO and sets `daily_review_capacity = 0`.** `agent_slot_limit` becomes 0,
   every Issue for that Project's agent blocks on `over_capacity` until the owner restores it — an
   explicit, discoverable override (Settings page), not a new concept (WF4 edge case 4).
5. **A capacity-blocked Issue's slot frees while a second, unrelated Issue also just became Ready
   in the same Project.** `sweepProject` and a direct `evaluate` call could both read
   `open_delegated_issue_count` before either writes — the same TOCTOU race the App Spec's own
   Q-NB11 names and explicitly declines to guard against at MVP's single-slot scale (see Risks).
   Worst case: one Issue briefly delegated one-over-limit, corrected on the next evaluation, never
   data corruption.
6. **The owner manually delegates a blocked Issue from Needs Your Call at the same instant
   `sweepProject` reaches it.** `delegated_at`'s first-write-wins invariant makes the loser a no-op
   with a UI notice, never a double Linear assignment — the race the App Spec's Cross-Story Impact
   Matrix already found and mitigated.
7. **An Issue's source `ActionItem` is somehow still owner-unresolved at evaluation time, or its
   `IssueBrief.dor_status` has reverted from `ready`.** Blocked (`owner_unresolved`/`dor_not_ready`)
   rather than delegated — see Proposed Solution's step-1 rationale for why this is checked even
   though no currently-specced path reaches it.
8. **Two Issues in the same Project become Ready near-simultaneously and both read a stale
   `open_delegated_issue_count`.** The distinct TOCTOU race Q-NB11 names — not mitigated here either
   (same MVP-scale reasoning; see Risks).

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none — every blocked state is re-evaluated on the next relevant event, and
  `ResolveDelegation` lets the owner override any block manually at any time.
- **Unverified vendor-capability claim, carried forward rather than assumed:** the brief names a
  spike (Q-NB14 #4) — does Cyrus's own Linear-Agent-SDK polling loop already self-throttle its
  parallelism, which would make part of this gate's concurrency count redundant? This session's
  web-fetch tooling was denied (same constraint noted in F2/F4's own Risks), so this could not be
  checked against Cyrus's actual source or docs. **Design response, not an assumption either way:**
  this spec builds the full concurrency-count gate regardless — if Cyrus does self-throttle, the
  gate is harmlessly redundant (a cheap read that never blocks anything Cyrus wouldn't have already
  paced itself); if it doesn't, the gate is load-bearing. Either way nothing here depends on the
  answer being one way or the other, so the open question doesn't block shipping this spec as
  designed — only the "is part of this small enough to simplify later" judgment waits on the spike.
- **Two known, explicitly-accepted TOCTOU races, not mitigated by design (not an oversight):**
  Q-NB11 (two different Issues reading a stale count) and this spec's own `sweepProject`-vs-manual
  race (edge case 5) — both bounded to "one Issue briefly over its stated limit, self-correcting on
  the next evaluation," never data corruption, at MVP's `agent_slot_limit` defaulting to 1. Revisit
  with a DB-level atomic increment only if that limit ever exceeds 1, per the App Spec's own PM
  challenge finding.
- **Compatibility:** greenfield for `CapacityPlan`; the `Issue` fields this spec writes were already
  reserved by Agent-Ready Issue Creation's schema, no new contract there. `ResolveDelegation` and
  `UpdateCapacitySettings` are new owner-facing surfaces with no prior consumer to break.

## 📋 Phasing

Single phase — US-4.1 and US-4.2 ship together (TLDR's scope-cohesion note); the settings-UI
addition isn't a separable story of its own, it's a precondition the gate needs to be configurable
at all, same footing as the gate itself.

- **Phase 1 — Capacity-aware auto-delegation** (US-4.1, US-4.2): the whole feature.

## 📋 Implementation Plan

### Phase 1: Capacity-aware auto-delegation

1. **Capacity/provisioning settings UI.** Add `coding_agent_parallel_limit`/`coding_agent_provisioned`
   to `/projects/:id`; add `daily_review_capacity` to `/settings`. Test: setting each field persists
   and is reflected on reload; `daily_review_capacity = 0` is accepted (the "away" convention, not a
   validation error).
2. **`CapacityPlan` schema + the five-step evaluation gate.** Implement `Scheduler.evaluate`,
   re-reading DoR/owner/client-facing/provisioning/capacity fresh on every call; write one
   `CapacityPlan` row per evaluation. Test: each of the five block reasons is independently
   reproducible from a specific input state; a passing Issue reaches the delegation step; a
   `CapacityPlan` row exists after every evaluation, win or block.
3. **Delegation write + idempotency.** `CodingAgentAdapter`/`TrackerAdapter` wiring; first-write-wins
   on `delegated_at`. Test: a passing evaluation sets `assignee_type`/`assignee_id`/`delegated_at`
   and fires `IssueDelegated`; a simulated concurrent second delegation attempt on the same Issue is
   a no-op with a notice, not a second Linear mutation.
4. **`sweepProject` on slot-freeing events.** Subscribe to `PRMerged`/`IssueAbandoned`; re-evaluate
   every `over_capacity` Issue in the affected Project, oldest-first, until slots run out again.
   Test: two Issues blocked on `over_capacity` in the same Project, one slot frees — the older one
   delegates, the newer one stays blocked.
5. **Needs Your Call queue + `ResolveDelegation`.** The `/delegation` page; both resolution actions;
   the disabled-not-merely-failing provisioning guard. Test: a blocked Issue of each reason appears
   with its specific text; `assign_member` clears the block and sets a human assignee;
   `delegate_to_agent` on a non-provisioned Project is rejected with the invariant's message, no
   partial write.
