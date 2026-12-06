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
spec is responsible for subscribing to it, not poll") — and reacts as follows:

- **`IssueReady`** → `evaluate(issue_id)` on that Issue.
- **`PRMerged`** → `sweepProject(project_id)`: a freed slot can unblock other queued Issues
  elsewhere in the Project.
- **`IssueAbandoned`** → **two actions, not one** (a gap a fresh-context review caught: the
  abandoned Issue itself is the one Issue most in need of re-evaluation, but `PRClosedWithoutMerge`'s
  own reaction — defined in PR Loop to Gated Merge, which owns none of this spec's fields — only
  resets the three fields that spec's own data model defines (`assignee_type`, `assignee_id`,
  `delegation_blocked_reason`); `delegated_at` is a field only this spec writes, and was left stale
  at its old timestamp by that reaction):
  1. This spec's own reaction resets `Issue.delegated_at = null` on the named Issue first — an
     ownership correction, not a duplicate of PR Loop's reaction (see Domain invariants: `delegated_at`
     is scoped "once per delegation episode," and abandonment ends the episode).
  2. Then `evaluate(issue_id)` runs on that same Issue — it is not, and must not be, left to
     `sweepProject` alone, since `sweepProject` only scans Issues already `over_capacity`-blocked, and
     an abandoned Issue is reset to `delegation_blocked_reason = none`, not `over_capacity`.
  3. `sweepProject(project_id)` also runs, for any other `over_capacity`-blocked Issue in the same
     Project that the freed slot can now unblock.

Both `evaluate` and the sweep's per-Issue re-evaluation run through the same five-step gate:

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
IssueReady ───────────────────────────────▶ Scheduler.evaluate(issue_id) ──┐
                                                                            │
IssueAbandoned ──▶ this Issue's delegated_at := null ──▶ evaluate(issue_id)┤
      │                                                                    │
      └────────────────────▶ Scheduler.sweepProject(project_id) ──────────┤
                                     (other over_capacity Issues,          │
                                      oldest IssueReady first)             │
PRMerged ─────────────────▶ Scheduler.sweepProject(project_id) ───────────┤
                                                                            │
                        ┌───────────────────────────────────────────────────
                        │
                        ├─ re-validate DoR/owner (fresh read)
                        ├─ client-facing? ──────────▶ pending_manual_review
                        ├─ not provisioned? ────────▶ agent_not_provisioned
                        ├─ over agent_slot_limit? ──▶ over_capacity
                        └─ else ─▶ CodingAgentAdapter.resolveAssignee()
                                   → TrackerAdapter.assignIssue()
                                      (mutation itself fails → delegation_write_failed, retry
                                       affordance in Needs Your Call — no local write either side)
                                   → Issue.assignee_type/assignee_id/delegated_at set
                                   → IssueDelegated fires
Every evaluation writes one CapacityPlan row + the Issue fields in a single transaction
(audit snapshot, win or block — no partial-evaluation state is ever observable)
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
| delegation_blocked_reason | one of `over_capacity`, `dor_not_ready`, `owner_unresolved`, `agent_not_provisioned`, `pending_manual_review`, `delegation_write_failed` (review finding H2 — App Spec enum amended), or `none` once delegated |
| delegated_at | set once per delegation episode, first-write-wins within an episode — the idempotency guard against a concurrent manual delegation from Needs Your Call (US-4.2) racing this spec's own auto-delegation. Reset to `null` by this spec's own `IssueAbandoned` reaction, ending the episode (review finding C1) — a new episode begins only at the next successful delegation |

**CapacityPlan** (new entity, first written by this spec — schema already defined in App Spec §1.4)
| Field | This spec's usage |
|---|---|
| subject_type | always `coding_agent` — this spec never writes a `member`-subject row (that's v2 multi-developer scheduling, out of scope here per the brief's own non-goal) |
| subject_id | `Project.id` — `agent_slot_limit`/`open_delegated_issue_count` are scoped per-Project (App Spec §1.4), not per-Workspace. The App Spec's own `CapacityPlan.subject_id` field has no further note beyond type `text`; using `Project.id` for `coding_agent`-subject rows (there being no Cadenza identity for the Coding Agent — §2) is this spec's own interpretive choice, not an App Spec fact (review finding L2) |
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
- `Issue.delegated_at` is set at most once per delegation episode — concurrent auto- and
  manual-delegation attempts on the same Issue never produce a double-assignment within an episode
  (first-write-wins, a UI notice on the losing side, never a second Linear mutation).
  `IssueAbandoned` ends the episode: this spec's own reaction resets `delegated_at = null` before
  re-evaluating the same Issue — an ownership correction over PR Loop to Gated Merge's
  `PRClosedWithoutMerge` reaction, which resets only the three fields its own data model defines
  (`assignee_type`, `assignee_id`, `delegation_blocked_reason`) and was never responsible for a
  field it doesn't write (review finding C1).
- `delegate_to_agent` (US-4.2's manual override) never bypasses the App Spec's full three-part
  delegation invariant — DoR-ready, owner-resolved, provisioning — only the capacity leg is
  deliberately overridden; an owner cannot hand the agent a brief the system itself knows is
  incomplete (review finding C2).
- `assign_member` (US-4.2) checks `Issue.delegated_at`/`assignee_type` are still unset before
  writing, the same race guard as the auto-delegation path — a concurrent auto-delegation that lands
  first is surfaced, never silently overwritten in Cadenza's own record while Linear already shows
  the agent assigned (review finding H3).
- An Issue whose source `ActionItem.is_client_facing = true` is never auto-delegated regardless of
  `agent_slot_limit` — the capacity gate is never consulted for this path at all (step 2 runs before
  step 4, and a block from step 2 is never re-evaluated by a capacity change).

## 📝 API Contracts

- `Scheduler.evaluate(issue_id) → void` — internal, triggered by `IssueReady`, by this spec's own
  `IssueAbandoned` reaction (after it resets `delegated_at`), and by `sweepProject`. Runs the
  five-step check above. **Write order and atomicity:** the `Issue` fields and the `CapacityPlan`
  audit row are written together in a single DB transaction — no partial-evaluation state is ever
  observable; a crash before commit leaves neither written, and the next triggering event
  re-evaluates from scratch.
  **Delegation-write failure (review finding, H2):** if step 5's `TrackerAdapter.assignIssue` call
  itself errors (timeout, rate limit, auth) rather than the gate blocking the Issue, the Issue is set
  to `delegation_blocked_reason = delegation_write_failed` (new value — App Spec enum amended, see
  this feature's Changelog entry) and surfaced in Needs Your Call with a manual **"retry
  delegation"** affordance (re-invokes `evaluate`, step 5 only). Unlike Agent-Ready Issue Creation's
  `createIssue` (a create, where a lost success response risks a duplicate resource), `assignIssue`
  sets an existing Issue's assignee to a specific id — calling it again with the same `assignee_id`
  after an ambiguous prior failure is idempotent by construction, no duplicate-resource risk, so no
  idempotency key is needed here. The Linear mutation is always attempted *before* the local
  `Issue.assignee_type/assignee_id/delegated_at` write within the same transaction (step 5's own
  ordering) — if the mutation fails, nothing local is written either, so retrying is always safe.
- `Scheduler.sweepProject(project_id) → void` — internal, triggered by `PRMerged` and by this
  spec's own `IssueAbandoned` reaction (after the abandoned Issue's own `evaluate` call). Re-runs
  `evaluate` for every Issue in `project_id` with `delegation_blocked_reason = over_capacity`,
  oldest `IssueReady` timestamp first, stopping as soon as `open_delegated_issue_count` reaches
  `agent_slot_limit` again (a freed slot can unblock more than one queued Issue if several were
  waiting and capacity allows).
- `ResolveDelegation(issue_id, decision: delegate_to_agent | assign_member, assignee_id?) → Issue`
  — owner-only, called from Needs Your Call (US-4.2).
  - `delegate_to_agent` deliberately overrides only the **capacity** gate (step 4) — that's the
    entire point of a manual override, same as the Proposed Solution's step-2 framing — but it
    re-runs the **other two legs of the App Spec's three-part delegation invariant** (§1.4 Ongoing
    invariants) in full: DoR-readiness and owner-resolution, exactly as `evaluate` does in steps 1
    and 3. **Review correction:** the first draft skipped these two checks, so an owner could click
    "delegate to agent" on an Issue sitting in Needs Your Call for `dor_not_ready` or
    `owner_unresolved` and hand the coding agent a brief the system itself knows is incomplete — a
    silent violation of a hard App Spec invariant. Rejected with a clear, reason-specific message if
    DoR isn't `ready`, the owner is unresolved, or `Project.coding_agent_provisioned = false`.
  - `assign_member` first checks `Issue.delegated_at`/`assignee_type` are still unset — see Domain
    invariants (the auto-vs-manual race, H3) — rejected with an "already delegated" notice if a
    concurrent auto-delegation landed first, never silently overwriting it. Otherwise sets
    `assignee_type = member`, `assignee_id` to the chosen Member, clears `delegation_blocked_reason`.
- **Split per review finding (M2 — the combined single-call shape left "both IDs," "neither ID," and
  mismatched field/ID combinations all unspecified):**
  - `UpdateProjectCapacity(project_id, coding_agent_parallel_limit?, coding_agent_provisioned?) →
    void` — owner-only; writes the named fields on `project_id`. No legality invariant beyond
    non-negative integers — unlike Playbook's `review_gate_rule` check, nothing here can reach an
    illegal combination.
  - `UpdateMemberCapacity(member_id, daily_review_capacity) → void` — owner-only; writes
    `daily_review_capacity` on `member_id`. Same non-negative-integer bound; `0` is explicitly legal
    (the "away" convention, edge case 4), not a validation error.

## 📝 UI/UX

- **Needs Your Call** (`/delegation`, already named in the App Spec's own Custom Pages table): one
  row per Issue with `delegation_blocked_reason ≠ none`, the specific reason shown as text (never a
  raw enum value), and the two actions from `ResolveDelegation` inline. A Project-not-provisioned,
  DoR-not-ready, or owner-unresolved row's "delegate to agent" action is disabled with the
  invariant's specific message, not merely failing after the click. A `delegation_write_failed` row
  (review finding H2) instead shows a "retry delegation" action in place of the usual two.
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
   **Review correction (H1):** the actual exposure is *sustained* over-delegation, not a
   self-correcting blip — see Risks for the honest statement of what this leaves open.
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
- **Two known, explicitly-accepted TOCTOU races, not mitigated by design (not an oversight) —
  risk statement corrected at review (H1):** Q-NB11 (two different Issues reading a stale count)
  and this spec's own `sweepProject`-vs-manual race (edge case 5/8). **The first draft called this
  "self-correcting" — that claim doesn't hold and has been dropped.** Nothing anywhere in this
  spec ever re-examines an Issue once its `delegation_blocked_reason` is `none`: once a race lets
  two Issues both pass the gate and both reach `assignee_type = coding_agent`, neither is revisited
  by a later evaluation — the apparent "fix" at the next event is actually just one of the two
  Issues reaching its own natural end (`PRMerged`/`IssueAbandoned`), not a correction of the
  over-limit state itself. At MVP's `agent_slot_limit` defaulting to 1, this is **sustained
  two-over-limit for the lifetime of both Issues**, not a brief blip — real resource contention for
  a single-parallel-session agent, accepted deliberately rather than built around, because: (a) it
  needs two Issues to become `Ready` in the same Project within the same race window, which is rare
  at MVP's expected meeting cadence, and (b) fixing it needs a DB-level atomic increment on
  `open_delegated_issue_count`, deferred to the same follow-up as Q-NB11 itself. Revisit together if
  `agent_slot_limit` ever exceeds 1 or this proves to happen in practice.
- **Q-NB7 carried forward, not blocking (review finding M1):** `ActionItem.is_client_facing` is now
  load-bearing for a *second* distinct safety purpose — gating unsupervised code execution (this
  feature's `pending_manual_review` check, step 2) — in addition to F2's client-disclosure gate,
  exactly the divergence risk Q-NB7 already names. Same framing as Q-NB11/Q-NB14 above: not blocking,
  revisit if the two purposes ever need to diverge (e.g. an Item safe to show a client but not safe
  to hand an agent unsupervised, or vice versa).
- **Compatibility:** greenfield for `CapacityPlan`; the `Issue` fields this spec writes were already
  reserved by Agent-Ready Issue Creation's schema, no new contract there. `ResolveDelegation` and
  `UpdateProjectCapacity`/`UpdateMemberCapacity` are new owner-facing surfaces with no prior consumer to break.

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
   `CapacityPlan` row per evaluation, in the same transaction as the Issue fields. Test: each of the
   five block reasons is independently reproducible from a specific input state; a passing Issue
   reaches the delegation step; a `CapacityPlan` row exists after every evaluation, win or block;
   `committed_hours` on that row correctly sums `estimate_hours` (falling back to
   `Workspace.default_unestimated_issue_hours`) across the Project's open delegated Issues (review
   finding L1 — previously untested despite being a `required` field).
3. **Delegation write + idempotency.** `CodingAgentAdapter`/`TrackerAdapter` wiring, Linear mutation
   before the local write, both in one transaction; first-write-wins on `delegated_at` within a
   delegation episode. Test: a passing evaluation sets `assignee_type`/`assignee_id`/`delegated_at`
   and fires `IssueDelegated`; a simulated concurrent second delegation attempt on the same Issue is
   a no-op with a notice, not a second Linear mutation; a simulated `assignIssue` failure leaves the
   Issue at `delegation_blocked_reason = delegation_write_failed` with no partial local write, and a
   subsequent "retry delegation" succeeds once the simulated failure is cleared.
4. **`IssueAbandoned` reaction + `sweepProject` on slot-freeing events.** Subscribe to `PRMerged`
   (→ `sweepProject` only) and `IssueAbandoned` (→ reset `delegated_at = null` on the named Issue,
   then `evaluate` that same Issue, then `sweepProject` for the rest of the Project). Test: an
   abandoned Issue is itself re-evaluated (not just reset) and can be re-delegated in a later
   episode; two other Issues blocked on `over_capacity` in the same Project, one slot frees — the
   older one delegates, the newer one stays blocked.
5. **Needs Your Call queue + `ResolveDelegation`.** The `/delegation` page; both resolution actions;
   the disabled-not-merely-failing provisioning guard; the "retry delegation" affordance for
   `delegation_write_failed`. Test: a blocked Issue of each reason (including
   `delegation_write_failed`) appears with its specific text; `assign_member` clears the block and
   sets a human assignee, and is rejected with an "already delegated" notice if a concurrent
   auto-delegation landed first; `delegate_to_agent` is rejected with a reason-specific message when
   DoR isn't ready, the owner is unresolved, or the Project isn't provisioned — no partial write in
   any case.
