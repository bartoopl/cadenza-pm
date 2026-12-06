# Agent-Ready Issue Creation

- Date: 2026-12-06
- Category: feature
- Priority signal: extreme — Phase 1 of §7, P0, no practical workaround (a human hand-writing the
  Issue Brief is today's status quo, exactly what this feature removes).
- Risk signal: low-medium — Linear Issue creation itself is the cheapest kind of integration in
  this spec (a thin wrapper over a native mutation); the real risk is in the Issue Brief/DoR
  drafting logic (new) and in Q-NB4 (Playbook location still undecided).
- Routing: om-spec-writing "Agent-Ready Issue Creation for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-agent-ready-issue-creation.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C3 Linear, C6 LLM, C7 GitHub), §1.3,
  §1.4 (`IssueBrief`, `Playbook`, `Issue`), §3 WF3, §4 WF3, §5 US-3.1–3.2, §7 Phase 1

## Problem

An approved Action Item is still just text — someone has to turn it into a Linear Issue a coding
agent can actually act on: context, acceptance criteria, a test plan, a branch name, all matching
the team's own `PLAYBOOK.md` conventions. Today that's hand-written per ticket. This feature
auto-drafts an Issue Brief that already passes Definition of Ready and creates the Linear Issue,
so the owner's review is a glance, not a writing exercise. ROI: the 2-minute-review target stated
in WF3, feeding directly into K1's end-to-end lead time.

## Agreed direction

In scope:
- **US-3.1** Review an auto-drafted Issue Brief that already passes DoR (rung 3 for the Linear
  create call — a thin wrapper over a native mutation, as cheap as this spec gets short of the PR
  loop; rung 3 for repo file hints via GitHub's native code-search API, re-scored at architect
  checkpoint #1 from a bespoke ranking heuristic; rung 5 for the brief-drafting/DoR-evaluation
  logic itself, genuine new domain code). Happy: the brief passes DoR on the first draft, owner
  glances and moves on. Alternate: `brief_repo_context_enabled = true` adds file hints, opt-in
  per Project (Q13). Failure: DoR fails → owner completes it manually in Cadenza, re-submits;
  only then does Issue creation proceed.
- **US-3.2** Be notified when an Issue Brief can't sync to Linear (rung 4, orchestration —
  reacting to the create call's own failure). Happy path n/a — this story exists for the failure
  path. Failure: retries keep failing → stays visibly `failed`, not indistinguishable from a
  normal ready brief (this closed a real gap found at the Phase 1 challenger gate).

Rejected: a bespoke file-relevance ranking heuristic for repo hints — GitHub's own code-search API
already does this cheaper (rung 3 instead of rung 5), confirmed at architect checkpoint #1; Cyrus
explores the repo itself regardless, so a missing hint degrades gracefully rather than blocking.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity | `owner` (internal) reviews/completes-if-needed; the Coding Agent is not a Cadenza identity at all (§2) — it only ever appears as a Linear assignee |
| Entity fields | `IssueBrief`, `Playbook`, `Issue` (tracker-side fields) — §1.4 |
| `IssueReady` event timing (fixed during Phase 2 drafting) | Fires only when `dor_status = ready` **AND** the Issue actually, successfully exists in Linear (`tracker_issue_id` assigned) — the two conditions are explicitly conjoined so a downstream consumer never acts on an Issue that doesn't exist yet |
| Repo access (Q13) | Opt-in per Project (`Project.brief_repo_context_enabled`); `false` ⇒ `IssueBrief.files_hint` is always empty, by invariant |
| Coding agent choice (Q3) | Cyrus (open-source, self-hostable, Claude Code over Linear's Agent SDK) — this feature only needs to create a correctly-shaped Linear Issue; delegation/assignment is Capacity-Aware Auto-Delegation's (F6) job, not this feature's |
| **Open, not blocking (Q-NB4)** | `PLAYBOOK.md` location (per repo, per Workspace, or both with override) is still undecided — this feature's design must pick a concrete default and document it, since the Issue Brief template and DoR checklist both come from the Playbook |

## Non-goals

- Deciding whether/when to delegate the Issue to the Coding Agent — that's Capacity-Aware
  Auto-Delegation (F6)
- The PR review/merge/close loop — that's PR Loop to Gated Merge (F4)
- Approving the source Action Item — that's Extraction & Approval Queue (F2), upstream of this
  feature

## Affected areas

- §4.5 module: Issue Authoring (behind `TrackerAdapter`, `LlmAdapter`)
- §3.5: no dedicated owner-facing page beyond the brief appearing in the Approval Queue's
  downstream state and a sync-failure indicator
- Upstream dependency: Linear GraphQL API (C3, `docs-only` only in the broad sense that all
  vendor APIs are — Issue creation itself carries no named grounding risk in §10)
