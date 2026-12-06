# Project Playbook Setup

## 📝 TLDR

Cadenza can't onboard a Project today without a Playbook — the Meeting Capture & Consent spec's
`AssignMeeting` already rejects assigning a Meeting to a Project with none configured, and
Agent-Ready Issue Creation's drafting reads one to generate an Issue Brief — but no spec actually
builds Playbook creation. This feature is minimal, structured-form CRUD: an owner fills in a DoR
checklist, an Issue Brief template, a branch-naming pattern, and a review-gate rule per Project.

**Found during F3's own spec-writing, corrected at review.** Agent-Ready Issue Creation's first
draft bundled this CRUD into itself ("the first feature to need it, so it builds it") — a
fresh-context review caught that this fails the same independence test that split Manual Upload
and the Retention Sweep out of Meeting Capture: Playbook CRUD has zero technical dependency on
brief-drafting/DoR-evaluation, and is in fact needed *before* either Meeting Capture or Agent-Ready
Issue Creation's own trigger chains can produce anything. Split out here.

## 📝 Problem Statement

Every Project needs exactly one Playbook before it can receive meetings or have Issues drafted for
it — two separate downstream features both gate on `Project.playbook_id` being set, but neither
builds the thing that sets it. Without this feature, no Project in the App Spec's Phase 1 bundle
(F1–F5) can actually be used end to end.

## 📝 Proposed Solution

An owner creates one Playbook per Project through a structured Cadenza form: an ordered list of
DoR checklist items (free text, e.g. "Has acceptance criteria," "References affected files when
relevant"), an Issue Brief template, a branch-naming pattern (e.g. `{issue_id}-{slug}`), and a
review-gate rule. `Playbook.source` is always `workspace_setting` for every Playbook this feature
creates — `repo_file` (reading a team's actual `PLAYBOOK.md` from their repo) stays a legal enum
value the App Spec's domain model already reserves, but is explicitly deferred: parsing a freeform
markdown file into structured fields is new, failure-prone LLM work this feature does not take on,
and Cyrus explores the repo itself regardless (the same reasoning the App Spec's architect
checkpoint already applied to Issue-Brief file hints).

## 📝 Architecture

Plain settings CRUD — no adapter, no external capability. The only two consumers:

- **Meeting Capture & Consent**'s `AssignMeeting` contract reads `Project.playbook_id IS NOT NULL`
  as a precondition — this feature is what makes that check ever pass.
- **Agent-Ready Issue Creation**'s brief-drafting reads a Playbook's `dor_checklist`,
  `issue_brief_template`, and `branch_naming_pattern` fields as drafting input, and evaluates
  `review_gate_rule`'s legality at Playbook-write time (this feature), not at drafting time.

This feature has no event of its own to raise — both consumers read the `Playbook` row directly
(a synchronous read, not an event reaction), since "does this Project have a Playbook" is a
point-in-time state check, not something to react to asynchronously.

## 📝 Data Model

**Playbook** (new, owned by this spec)
| Field | Type | Multi | Required | Notes |
|---|---|---|---|---|
| id | uuid | no | yes (system) | |
| workspace_id | relation→Workspace | no | yes | |
| source | select(repo_file, workspace_setting) | no | yes | **always `workspace_setting`** for every Playbook this spec's `CreatePlaybook`/`UpdatePlaybook` calls produce; `repo_file` is a legal value the schema reserves for a future spec, never written by this one |
| dor_checklist | text | yes | yes, min 1 | ordered list of DoR check items, free text |
| issue_brief_template | text | no | yes | a template string with named placeholders (`{{context}}`, `{{acceptance_criteria}}`, `{{test_plan}}`, `{{branch_name}}`) — the exact substitution contract is Agent-Ready Issue Creation's concern (it's the only consumer that renders a template), this spec only stores the string |
| branch_naming_pattern | text | no | yes | e.g. `{issue_id}-{slug}` |
| review_gate_rule | select(human_approval, ci_plus_agent_reviewer) | no | yes | **invariant (App Spec challenger finding #4):** `ci_plus_agent_reviewer` can only be persisted when `Workspace.agent_reviewer_capability_enabled = true` — rejected at the domain layer otherwise, not merely hidden in the UI |

### Domain invariants

- `Playbook.review_gate_rule = ci_plus_agent_reviewer` is only legal when
  `Workspace.agent_reviewer_capability_enabled = true` — checked on both `CreatePlaybook` and
  `UpdatePlaybook`, not just at creation.
- `Project.playbook_id` is required before `AssignMeeting` (Meeting Capture spec) will succeed —
  this spec does not re-implement that check, only supplies the row that lets it pass.

## 📝 API Contracts

- `CreatePlaybook(project_id, dor_checklist[], issue_brief_template, branch_naming_pattern, review_gate_rule) → Playbook`
  — owner-only; rejected if `review_gate_rule = ci_plus_agent_reviewer` and
  `agent_reviewer_capability_enabled = false`; `source` is always set to `workspace_setting`.
- `UpdatePlaybook(playbook_id, …same fields) → Playbook` — same validation. **Does not
  retroactively re-evaluate** any `IssueBrief` already drafted or sitting `rejected` — Agent-Ready
  Issue Creation's own re-submission flow always reads the *current* Playbook at re-evaluation
  time (a deliberate choice documented there, not here), so an edit here takes effect on the next
  read, not via any callback this spec owns.

## 📝 UI/UX

- **Project settings — Playbook** (`/projects/:id`, owner): a form for the four
  `workspace_setting` fields; the review-gate-rule dropdown disables `ci_plus_agent_reviewer`
  (greyed out, not hidden) when `agent_reviewer_capability_enabled = false`, so the owner sees
  *why* it's unavailable rather than wondering where it went.
- A Project with no Playbook yet shows a visible "no Playbook configured — meetings can't be
  assigned here yet" state wherever that Project is referenced (Project list, Meeting-assignment
  picker) — never a silent dead end for an owner who hasn't set one up.

No `Prototype:` reference — no design has been produced yet; `om-ux-design` can be invoked
separately once this spec is accepted.

## 📝 Edge Cases & Failure Scenarios

1. **An owner sets `review_gate_rule = ci_plus_agent_reviewer` on a Workspace where
   `agent_reviewer_capability_enabled = false`** → rejected at the domain layer with a clear
   message — this is the exact deadlock the App Spec's own Phase-1 challenger gate found (every PR
   would wait on a reviewer capability that doesn't exist) and fixed as a schema-level guard; this
   spec is what actually implements it.
2. **A Project is created with no Playbook and a meeting gets scheduled against it anyway.** Not
   this feature's problem to solve — `AssignMeeting`'s own rejection (Meeting Capture spec) is the
   enforcement point; this feature's UI/UX empty state (above) is the discoverability fix so an
   owner isn't left guessing why assignment failed.
3. **An owner edits a Playbook's `dor_checklist` while an `IssueBrief` for that Project sits
   `rejected`, mid-completion by a Member.** Explicitly out of scope here — Agent-Ready Issue
   Creation's own re-submission flow always reads the Playbook fresh at evaluation time (its
   documented choice, not a race this spec needs to guard against).

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none — Playbook fields can be edited freely; the one legality check
  (`review_gate_rule`) is re-validated on every write, so an invalid state can't be reached and
  then left stuck.
- **Compatibility:** greenfield — no existing contract to break. `issue_brief_template`'s
  placeholder syntax is the one surface worth keeping stable once Agent-Ready Issue Creation
  implements its renderer, since this spec ships first and defines the stored shape.
- **Sequencing:** this feature has no upstream dependency of its own (no prior spec's event or
  entity it needs) — it is, if anything, a **prerequisite** both Meeting Capture & Consent and
  Agent-Ready Issue Creation already assumed exists. Recommend treating it as shippable in parallel
  with or before F1, not strictly after it in the Phase 1 build order, even though it was
  discovered while writing F3.

## 📋 Phasing

One phase — this is already the smallest independently-shippable unit; nothing in it benefits from
further splitting.

## 📋 Implementation Plan

### Phase 1: Playbook CRUD

1. **Schema + domain invariant.** `Playbook` table; `CreatePlaybook`/`UpdatePlaybook` enforce the
   `ci_plus_agent_reviewer` legality check at the domain layer. Test: creating a Playbook with
   `review_gate_rule = ci_plus_agent_reviewer` on a Workspace where
   `agent_reviewer_capability_enabled = false` is rejected with a clear message; the same call
   succeeds once that capability is enabled; updating an existing Playbook to the disallowed value
   is rejected the same way creation is.
2. **Project settings UI.** The Playbook form, the disabled-not-hidden review-gate option, and the
   "no Playbook configured" empty state wherever a Project without one is referenced. Test: a
   Project with no Playbook shows the empty-state message in the Meeting-assignment picker; filling
   in and saving the form creates a Playbook and the empty state disappears.
