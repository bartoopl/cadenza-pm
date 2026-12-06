# PR Loop to Gated Merge

Extends: `2026-12-06-cadenza-agent-ready-issue-creation.md` — adds webhook-driven update logic for
`Issue`'s PR-tracking fields (`pr_url`, `tracker_status`, `closed_at`), which that spec creates but
explicitly does not write to ("later updates via webhook are F4's job, not built here").

## 📝 TLDR

Once a coding agent opens a PR against a delegated Issue, someone still has to notice it merged
(or didn't) and close the loop in Linear by hand. This feature wires the **native** Linear↔GitHub
integration so a PR auto-links to its Issue and auto-closes it on merge — Cadenza's own job is
just mirroring the resulting state idempotently and catching the one case native linking doesn't
handle: an abandoned PR that leaves an Issue in permanent, unnoticed limbo.

**No Open Questions gate for this spec.** The brief has exactly one story (US-5.1) — the
mandatory "would it function without the others" scope-cohesion check has nothing to test against,
since there's only one capability here. The one named unknown in the brief (webhook idempotency)
is an engineering design question, not a product decision, and is resolved below rather than put
to the requester.

## 📝 Problem Statement

A delegated Issue's PR lifecycle (opened → reviewed → merged, or abandoned) happens entirely in
GitHub/Linear today; without this feature, Cadenza has no record of it at all — K2 (agent
no-rework rate) has nothing to measure, and an abandoned PR leaves its Issue silently stuck
"in progress" forever, never re-offered to the scheduler.

**A scope correction carried over from this spec's own brief, found while writing the sibling
Agent-Ready Issue Creation / Project Playbook Setup specs.** The brief scored "the Review Gate
deadlock guard" (rejecting `Playbook.review_gate_rule = ci_plus_agent_reviewer` unless
`agent_reviewer_capability_enabled = true`) as this feature's one genuinely new piece of domain
code. That guard is now **already built** — it shipped as `Project Playbook Setup`'s own domain
invariant on `Playbook` (the entity that field actually lives on), discovered necessary before
this spec was even reached. This feature has nothing further to add there; it only *relies on* the
guard already holding, the same way it relies on GitHub branch protection actually enforcing
whatever `review_gate_rule` says externally. **This feature's real scope is therefore smaller than
its brief assumed: webhook mirroring and the abandoned-PR re-queue, not a guard of its own.**

## 📝 Proposed Solution

Configuration, not code, for the happy path: the native Linear↔GitHub integration (C4) — Issue ID
in the branch name, PR title, or magic words — links a PR to its Issue and auto-transitions the
Issue to Done on merge, for free. Cadenza's own build is exactly two things:

1. **Idempotent webhook mirroring.** Linear's webhook delivery is at-least-once and can arrive
   out of order (already flagged in the App Spec's Phase 0 "carried to Phase 1" list, unresolved
   until now). **Corrected at review:** the original design for this ("last-write-wins by the
   event's own timestamp") asserted that Linear's webhook payload carries a reliable per-PR-event
   timestamp without ever confirming that against Linear's actual API — an unverifiable assumption
   this session's tooling couldn't check live either (see Risks). Replaced with a mechanism that
   needs no cross-system timestamp at all: each PR this spec tracks (the primary one, and
   separately a conflicting second one) has its own small **lifecycle state machine** — `none →
   open → {merged | closed_without_merge}` — and only a forward transition is ever applied. A
   duplicate or out-of-order webhook (e.g. a redelivered `PROpened` arriving after `PRMerged`
   already applied) simply isn't a valid transition from the current state and is a no-op,
   regardless of arrival order or any timestamp. Simpler and does not depend on an unconfirmed
   vendor payload field.
2. **Abandoned-PR re-queue.** `PRClosedWithoutMerge` (a PR closed without merging) resets the
   Issue to a re-schedulable state and raises an explicit event for F6 to pick up — the gap the
   Phase-1 App Spec challenger gate found: without this, an abandoned PR's Issue sits "in progress"
   forever with nobody told it needs re-delegating.
3. **Non-delivery reconciliation.** Webhook reordering/duplication isn't the only delivery failure
   mode — Linear's webhook can simply never arrive at all (a dropped delivery, not a reordered one;
   **added at review**, the original edge-case list only covered reordering/duplication). A
   periodic reconciliation sweep (reusing the same "grace-window timeout" pattern Meeting Capture
   already established for a different kind of silent stall) polls Linear directly for any
   Delegated Issue whose PR state hasn't been mirrored in an implausibly long window, and self-
   heals from the authoritative source — not a second webhook path, a fallback for when webhooks
   stop being trustworthy at all.

A third, smaller case this spec also closes: a **second PR** opened against an Issue that already
has one (a retried agent attempt, a stale PR left open) is flagged for a human, never silently
overwriting `pr_url` or double-firing `PRMerged`.

## 📝 Architecture

```
GitHub PR opened, title/branch references Issue ──▶ native Linear↔GitHub (C4, zero Cadenza code)
                                                              │
                                                    Linear webhook ──▶ PROpened
                                                              │
                                WebhookMirrorService (per-PR state machine: none→open→{merged|closed})
                                                              │
                              ┌───────────────────────────────┼───────────────────────────────┐
                        PR merged                    PR closed w/o merging              2nd PR opened
                        (native auto-close               (`PRClosedWithoutMerge`)        on same Issue
                         in Linear) ──▶ PRMerged            │                                  │
                              │                     reset Issue state,              flag conflict,
                        Issue.closed_at set,         fire `IssueAbandoned`           notify owner,
                        tracker_status = Done         ──▶ F6 reacts                  never overwrite
                                                                                        pr_url
                                                              │
                                          (fallback, all paths) periodic reconciliation sweep
                                          polls Linear directly for any un-mirrored Delegated Issue
```

`TrackerAdapter` (C3, already introduced by Agent-Ready Issue Creation) gains webhook-receiving
responsibility here — the same adapter, a new responsibility, not a new named adapter. Review Gate
enforcement itself (`human_approval` or, in a future capability, `ci_plus_agent_reviewer`) happens
in GitHub branch protection, external and read-only to Cadenza (C7) — this spec never blocks a
merge itself, it only observes and mirrors the outcome.

**Upstream dependencies:** Agent-Ready Issue Creation (the `Issue` row and its `tracker_issue_id`
must exist) and Project Playbook Setup (the Review Gate legality guard this feature relies on,
already enforced there). **Downstream:** F6 (Capacity-Aware Auto-Delegation) is the consumer of a
re-queued Issue after `PRClosedWithoutMerge` — this spec resets the Issue's state but does not
decide *when* or *to whom* it gets re-delegated; that's F6's own scheduling logic.

## 📝 Data Model

**Issue** (extends `2026-12-06-cadenza-agent-ready-issue-creation.md`'s entity — new fields this
spec adds, plus the fields that spec left at their defaults for this one to write)
| Field | Type | Required | Notes |
|---|---|---|---|
| pr_url | text | no | **written by this spec** on the first `PROpened` for this Issue; immutable once set — see `conflicting_pr_url` below for a second PR |
| tracker_status | text | yes (system) | **updated by this spec** via webhook, gated by `pr_state`'s transition rule (see invariants) |
| closed_at | datetime | no | **written by this spec** on `PRMerged` |
| pr_state | select(none, open, merged, closed_without_merge) | yes (system) | **new field, replaces the originally-proposed timestamp-based mechanism (corrected at review)** — the primary PR's own lifecycle; only a forward transition (`none→open`, `open→merged`, `open→closed_without_merge`) is ever applied, making the mechanism self-idempotent without needing any cross-system timestamp |
| conflicting_pr_url | text | no | **new field, added here** — set when a second PR is opened against an Issue that already has a `pr_url`; surfaced to the owner, never auto-resolved |
| conflicting_pr_state | select(none, open, merged, closed_without_merge) | no | **new field, added here (High finding at review: a single Issue-level state/timestamp can't represent two independent PR timelines once a conflict exists)** — tracked separately from `pr_state` with the same forward-only transition rule, so an event about the conflicting PR is never compared against the primary PR's state or vice versa |

### Domain invariants (this feature's scope)

- A webhook event implies a transition on exactly one of `pr_state`/`conflicting_pr_state` (never
  both); a transition that is not a valid forward move from that field's current value (e.g.
  `merged → open`, or re-applying the value already held) is **discarded as a no-op**, regardless
  of arrival order or delivery count. This holds per-PR, not per-Issue — the two state fields never
  gate each other.
- `Issue.pr_url`, once set, is never overwritten by a later `PROpened` for the same Issue — a
  second PR sets `conflicting_pr_url`/`conflicting_pr_state` instead and leaves `pr_url`/`pr_state`
  untouched.
- `PRMerged`/`PRClosedWithoutMerge` only transition `tracker_status`/`closed_at` when they name the
  Issue's own `pr_url` (i.e. drive `pr_state`) — the same event naming `conflicting_pr_url` instead
  only drives `conflicting_pr_state` and surfaces the "non-primary PR merged" notice, never
  `tracker_status`/`closed_at`.

### Domain events

| Event | Raised when | Reacted to by |
|---|---|---|
| `PROpened` | A Linear webhook reports a PR now linked to an Issue (native C4) | First occurrence (`pr_state: none → open`) sets `Issue.pr_url`; a subsequent occurrence for the same Issue (`conflicting_pr_state: none → open`) sets `conflicting_pr_url` and notifies the owner instead |
| `PRMerged` | A Linear webhook reports the linked PR merged | On `pr_state: open → merged`: sets `Issue.tracker_status = Done`, `closed_at`. On `conflicting_pr_state: open → merged`: surfaces the "non-primary PR merged" notice only |
| `PRClosedWithoutMerge` | A Linear webhook reports the linked PR closed without merging | On `pr_state: open → closed_without_merge`: resets `Issue.assignee_type = null`, `assignee_id = null`, `delegation_blocked_reason = none` (the three delegation fields Agent-Ready Issue Creation's Data Model actually defines — **correction at review**: the original draft referenced a `delegated_at` field that spec never defines; dropped), and fires **`IssueAbandoned`** (new event, added here) |
| `IssueAbandoned` (new, added here) | Raised by the `PRClosedWithoutMerge` reaction above | F6 (Capacity-Aware Auto-Delegation) reacts to this explicitly, the same way it reacts to `IssueReady` — **correction at review**: the original draft said only "resets the Issue... for F6 to re-offer" with no actual trigger named; F6's own spec must subscribe to this event, not poll |

## 📝 API Contracts

- `HandleTrackerWebhook(event: PROpened | PRMerged | PRClosedWithoutMerge, payload) → void` — the
  single webhook entry point; resolves which of `pr_state`/`conflicting_pr_state` the event targets
  from the PR identifier in `payload` (not a timestamp), applies the forward-transition check
  before any write. This is the only new "endpoint" this feature has, everything else is
  native-integration configuration.
- `ReconcileDelegatedIssues() → void` — internal, scheduled (not owner-facing): polls Linear
  directly for Delegated Issues whose `pr_state` hasn't changed in an implausibly long window and
  re-derives it from Linear's current state — the fallback for total webhook non-delivery (added
  at review), not a replacement for the webhook path.
- No owner-facing mutation commands beyond the PR-conflict notification — this feature is entirely
  reactive (webhook in, state out) plus the one notification.

## 📝 UI/UX

- **PR status on the Issue's existing surfaces** (wherever an Issue is already shown, e.g. the
  Issue Brief review from Agent-Ready Issue Creation, or Linear itself): `pr_url` as a link,
  `tracker_status` reflected directly — no new dedicated page, since Linear is already the Issue's
  home.
- **PR-conflict notification**: a lightweight in-app notice naming both the original and the
  conflicting PR, pointing the owner to resolve it manually in GitHub/Linear — not a new queue
  page, reusing the same in-app notification channel F2/F3 already established for failure states.

No `Prototype:` reference — no new screen; this feature only annotates existing ones.

## 📝 Edge Cases & Failure Scenarios

1. **CI fails or a reviewer requests changes.** The Issue correctly stays open — this is K2's
   "rework" signal, not a failure of this feature. No webhook fires that this spec needs to act on
   until an actual merge or close event arrives.
2. **The PR is closed without merging** (abandoned/superseded) → `PRClosedWithoutMerge` resets the
   Issue to a re-schedulable state (F6's job to re-offer it) — never left "in progress" forever.
3. **The branch name doesn't match the Playbook's convention.** The native Linear↔GitHub
   title/body-keyword linking still works as a fallback (C4's own behavior) — nothing for this
   spec to handle.
4. **A mis-ordered or duplicate webhook arrives** (e.g. a retried delivery, or `PROpened` arriving
   after a later `PRMerged` due to transport delay) → the forward-transition invariant rejects it:
   `open → open` (a re-delivered `PROpened`) and `merged → open` (a stale `PROpened` arriving after
   `PRMerged` already applied) are both invalid moves from the current `pr_state`, so neither is
   applied — a duplicate or out-of-order delivery of an already-superseded event is a no-op.
5. **A second PR is opened against an Issue that already has one.** `conflicting_pr_url` is set,
   the owner is notified, `pr_url` is untouched — never silently overwritten, never silently
   dropped.
6. **The conflicting (second) PR is the one that actually merges, not the original.** Surfaced as
   "a non-primary PR merged — resolve manually," per the `PRMerged` invariant above — this spec
   does not guess which PR represents the "real" completion; that's the owner's call.
7. **`review_gate_rule = ci_plus_agent_reviewer` is configured for a Project.** Already rejected at
   write time by Project Playbook Setup's own invariant — by the time this feature's webhooks ever
   fire, that value can't exist to deadlock against. Nothing for this spec to re-check.
8. **Linear never sends a webhook at all for a given PR state change** (added at review — distinct
   from reordering/duplication, this is total non-delivery) → the periodic reconciliation sweep
   (`ReconcileDelegatedIssues`) catches any Delegated Issue whose `pr_state` has gone implausibly
   stale and re-derives it directly from Linear — the exact "silently stuck forever" failure mode
   this feature exists to prevent must not have a hole at the one layer (webhook delivery itself)
   this spec otherwise entirely trusts.

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none — every write here is a mirror of Linear/GitHub's own state, not a
  Cadenza-originated decision; the source of truth stays external, and a wrong mirror can always
  be corrected by processing a corrective webhook (or, at worst, a manual data fix) without undoing
  any real-world action.
- **Compatibility:** greenfield on top of two greenfield features — no existing contract to break.
  The webhook payload shape itself is Linear's (C3), not Cadenza's to design — this spec only
  commits to its own idempotency/ordering contract on top of whatever Linear sends.
- **This session's research gap (added at review, same honesty pattern F2/F3 used for their own
  unverified vendor claims):** the original design asserted Linear's webhook payload carries a
  reliable per-PR-event timestamp, without ever confirming that against Linear's actual API — this
  session's tooling could not fetch Linear's docs live to check (network access denied). Rather
  than ship on an unverified vendor-payload assumption, the mechanism was redesigned around
  forward-only state transitions (`pr_state`/`conflicting_pr_state`), which need nothing from the
  payload beyond the event type and which PR it names — both unambiguous. This is more robust, not
  a workaround: confirm at build time whether Linear's payload also happens to carry a usable
  timestamp, but the design no longer depends on it either way.
- **Scope re-scoring (added here, same pattern as F2/F3's own reviews):** this feature's brief
  costed 4 atomic commits (Branch/PR open 0, Review Gate guard 1, Auto-close 0, Mirror 3) against
  the original WF5 gap matrix. The Review Gate guard's 1 commit **already shipped** as part of
  Project Playbook Setup's own domain invariant — this feature's actual remaining build is **3
  commits** (idempotent webhook mirroring + abandoned-PR re-queue + conflict detection, all within
  the same "Mirror" bucket). Recommend re-scoring WF5 from 4 → 3 in the App Spec's gap matrix,
  carried into its Changelog alongside this spec.
- **Sensitive data:** none new — this feature only moves Issue-identifier/status metadata (PR
  URLs, timestamps, tracker status strings), never meeting content or Evidence text.

## 📋 Phasing

**Split into two phases at review** — the original single-phase framing bundled second-PR conflict
detection in with the core mirroring/re-queue loop, but conflict detection is a genuinely separable
increment: the core loop is fully useful on a simpler baseline (ignore/overwrite-last a second
`PROpened`, a rare case) before conflict detection exists.

- **Phase 1 — Native linking, idempotent mirroring, re-queue, reconciliation** (US-5.1's core): the
  happy path plus both failure paths the brief named (abandoned PR, total webhook non-delivery).
  Independently complete and useful — K2 can already be measured, and no Issue gets silently stuck.
- **Phase 2 — Second-PR conflict detection**: a real but rare case (a retried agent attempt, a
  stale PR left open); ships as a refinement once the core loop is live, not a blocker for it.

## 📋 Implementation Plan

### Phase 1: Native linking, idempotent mirroring, re-queue, reconciliation

1. **Native Linear↔GitHub configuration.** Document/verify the branch-naming-pattern ↔ magic-words
   linking setup per the Playbook's `branch_naming_pattern` (Agent-Ready Issue Creation) — pure
   configuration, zero Cadenza code. Test: a PR whose branch/title references a Delegated Issue's
   ID links to it natively, confirmed by Linear's own UI showing the link (a manual verification
   step, not an automated one, since there's no Cadenza code path to unit-test here).
2. **Webhook receiver + forward-only state transitions.** `HandleTrackerWebhook` resolves
   `PROpened`/`PRMerged`/`PRClosedWithoutMerge` against `pr_state`'s current value, applying only a
   valid forward transition (`none→open`, `open→merged`, `open→closed_without_merge`); anything
   else is a no-op. Test: a duplicate delivery of an already-applied event (e.g. `PROpened` twice)
   leaves state unchanged; a stale `PROpened` arriving after `PRMerged` was already applied is
   rejected (`merged → open` is not a valid transition) and never reverts `tracker_status`/
   `closed_at`.
3. **Abandoned-PR re-queue + `IssueAbandoned` event.** On `pr_state: open → closed_without_merge`,
   reset `assignee_type`/`assignee_id` to null and `delegation_blocked_reason` to `none`, then fire
   `IssueAbandoned`. Test: an Issue whose PR closes without merging is reset to those exact field
   values and `IssueAbandoned` fires exactly once; F6's own spec is responsible for subscribing to
   it (out of this spec's test scope, but the event's existence is).
4. **Reconciliation sweep.** `ReconcileDelegatedIssues` runs on a schedule, polls Linear for any
   Delegated Issue whose `pr_state` hasn't changed in an implausibly long configured window, and
   re-derives it from Linear's current state. Test: an Issue whose webhook was simulated as never
   delivered is still correctly reflected after the next sweep runs; an Issue whose webhook *did*
   arrive normally is left untouched by the sweep (no double-application).

### Phase 2: Second-PR conflict detection

5. **Second-PR conflict detection.** On a `PROpened` resolving to `conflicting_pr_state: none →
   open` (i.e. `pr_url` was already set by a different PR), write `conflicting_pr_url` and notify
   the owner; on `conflicting_pr_state: open → merged`, surface the "non-primary PR merged" notice
   rather than touching `tracker_status`/`closed_at`. Test: a second PR against an Issue never
   overwrites `pr_url`/`pr_state`; the owner receives a distinct notification naming both PRs; a
   merge of the conflicting PR is flagged, not treated as the Issue's real completion.
