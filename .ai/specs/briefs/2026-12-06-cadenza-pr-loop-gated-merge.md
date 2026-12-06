# PR Loop to Gated Merge

- Date: 2026-12-06
- Category: feature
- Priority signal: extreme — Phase 1 of §7, P0; cheap (4 commits) but required to close the loop
  K1/K2 depend on — without it a delegated Issue never actually finishes.
- Risk signal: low — the cheapest workflow in the entire spec (§4: "mostly configuration, not
  code"); the only named risk is domain-level (the Review Gate deadlock guard), not vendor-side.
- Routing: om-spec-writing "PR Loop to Gated Merge for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-pr-loop-gated-merge.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C4 PR↔Issue linking, C7 GitHub),
  §1.4 (`Issue` PR fields, `agent_reviewer_capability_enabled`), §3 WF5, §4 WF5, §5 US-5.1,
  §7 Phase 1

## Problem

Once a coding agent opens a PR against a delegated Issue, someone still has to notice it merged
(or didn't) and close the loop in the tracker by hand. This feature wires the native Linear↔GitHub
integration so a PR is automatically linked to its Issue, gated by a review, and auto-closes the
Issue on merge — with an abandoned/superseded PR re-queuing the Issue instead of leaving it in
permanent, unnoticed limbo. ROI: zero manual tracker bookkeeping per merged Issue; this is the
exact mechanism K2 (agent no-rework rate) measures against.

## Agreed direction

In scope:
- **US-5.1** Review and merge the agent's PR so the Issue closes itself (rung 1–2 for the
  link/auto-close — pure configuration of native Linear↔GitHub, zero Cadenza code; rung 3 for
  webhook mirroring of `tracker_status`/`pr_url`/`closed_at`/`PRClosedWithoutMerge`; rung 5 for
  the one genuinely new piece, the Review Gate deadlock guard). Happy: PR passes review, merges,
  Issue auto-closes natively. Alternate: PR needs changes — Issue correctly stays open (this *is*
  K2's rework signal, not a failure of this feature). Failure: PR closed without merging →
  `PRClosedWithoutMerge` fires, Issue automatically re-queues for re-delegation — this closed a
  real unnoticed-limbo gap found at the Phase 1 challenger gate. A second PR opened on the same
  Issue is flagged as a conflict for human resolution, never silently overwritten.

Rejected: building any bespoke PR-linking or auto-close mechanism — the native Linear↔GitHub
integration (issue ID in branch/PR title/magic words) already does this for free; this feature's
only real code is the domain-level guard, not the integration itself.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity | `owner` reviews/merges (Review Gate in MVP is always `human_approval`, §1.4); the Coding Agent opens the PR but is not a Cadenza identity |
| Review Gate modes | `human_approval` (MVP) vs. `ci_plus_agent_reviewer` — the latter is **domain-blocked** by `agent_reviewer_capability_enabled` until an agent-reviewer capability actually ships; this is intentional (prevents a deadlock where a Playbook requires a reviewer that doesn't exist), not a gap to close in this feature |
| Entity fields | `Issue`'s PR-tracking fields (`pr_url`, `tracker_status`, `closed_at`) — §1.4 |
| Events | `PROpened`, `PRMerged`, `PRClosedWithoutMerge` — all three already fully specified, §1.4 |

## Non-goals

- Building or enabling an agent-reviewer capability — out of MVP scope entirely; the guard that
  blocks `ci_plus_agent_reviewer` until one exists stays in place
- Delegating the Issue to the agent in the first place — that's Agent-Ready Issue Creation (F3)
  handing off to Capacity-Aware Auto-Delegation (F6) or a manual Linear assignment

## Affected areas

- §4.5 module: none dedicated — this is almost entirely native-integration configuration plus one
  small domain guard, not a module of its own
- Upstream dependency: native Linear↔GitHub integration (C4), GitHub review/CI signal (C7,
  read-only)
