# Agent-Ready Issue Creation

## 📝 TLDR

Today, turning an approved Action Item (shipped by
`2026-12-06-cadenza-extraction-approval-queue.md`) into a real Linear Issue a coding agent can act
on means someone hand-writing context, acceptance criteria, a test plan, and a branch name per the
team's own conventions — 10–20 minutes per task. This feature proposes auto-drafting an Issue
Brief that already passes Definition of Ready and creating the Linear Issue from it, so the
owner's involvement drops to a 2-minute glance instead of a writing exercise.

**Scope resolved at the gate:** both stories stay in one document (Q1: a — US-3.2 is purely the
failure path of US-3.1's own Linear-creation step, the same relationship F2's US-2.4 had to its
own pipeline). The Playbook source model for MVP is `workspace_setting` only (Q2: a).

**Scope correction made at review:** this spec's first draft also bundled Playbook CRUD into
itself ("this is the first feature to need it"). A fresh-context review correctly rejected that
reasoning — Playbook management has zero technical dependency on brief-drafting/DoR, and is
actually a precondition the Meeting Capture & Consent spec already needed first. Split out to
`2026-12-06-cadenza-project-playbook-setup.md`; this spec now only **consumes** an existing
Playbook, exactly as it consumes an `ActionItem`.

## 📝 Problem Statement

An approved Action Item is still just text. Someone has to turn it into a Linear Issue a coding
agent can execute: context, acceptance criteria, a test plan, a branch name, all matching the
team's conventions — hand-written per ticket today. Cadenza's App Spec (WF3) targets 0 minutes
authored by a human, under 2 minutes spent reviewing a draft that already passes Definition of
Ready — the final segment of K1's end-to-end lead time.

## 📝 Proposed Solution

**Pipeline:** `ItemApproved` (kind = `action_item`) → `IssueBriefService` drafts an `IssueBrief` via
`LlmAdapter`, given the Action Item's summary + Evidence text and the Project's `Playbook` (read
fresh from `2026-12-06-cadenza-project-playbook-setup.md`'s entity — DoR checklist, template,
branch pattern) → the LLM both drafts the brief fields and self-reports pass/fail against each DoR
checklist item → `dor_status = ready` (all items pass) or `rejected` (the Member completes the
failing fields manually in Cadenza and re-submits, re-evaluating DoR against the **current**
Playbook, not a snapshot — see Edge Cases) → once `ready`, `TrackerAdapter` renders the brief
against the Playbook's template and creates the Issue in Linear → only once creation actually
succeeds (`tracker_sync_status` leaves `pending`/`failed`) does `IssueReady` fire, hand-off to F6.

**Repo file hints**: when `Project.brief_repo_context_enabled = true` (Q13, a per-Project opt-in),
the brief-drafting flow calls GitHub's **read-only API directly** (App Spec §0 C7 — "via C4 +
read-only GitHub API," deliberately left without a named adapter, the same way the App Spec itself
treats this capability) with the Action Item's summary as a search query, feeding the top matches
to the LLM as optional context. **Correction made at review:** the first draft invented a
`RepoSearchAdapter` abstraction here; dropped — C7 is the one capability in the catalog the App
Spec intentionally keeps as a direct call, not behind a named adapter, and this spec should match
that, not add weight the architect checkpoint already decided against.

## 📝 Architecture

```
ItemApproved (kind = action_item) ──▶ IssueBriefService
                                            │
                        brief_repo_context_enabled? ──▶ GitHub read-only code-search (opt-in, degrades to no hints on failure)
                                            │
                        LlmAdapter.draftBrief(action_item, playbook, file_hints?)
                        ──▶ { title, context_md, acceptance_criteria, test_plan, branch_name,
                               dor_checklist_results }
                                            │
                        dor_status = ready ⟺ every dor_checklist_results[i].pass
                                            │
                        ready ──▶ renderIssueBody(playbook.issue_brief_template, brief fields)
                                            │
                                 TrackerAdapter.createIssue(title, body, idempotency_key = issue_brief_id)
                                            │                                  │
                                       on success                      Issue (tracker mirror)
                                            │                           tracker_sync_status
                              rejected ──▶ Member completes manually     clears; IssueReady
                                     ──▶ re-submit (re-evaluates against current Playbook)
```

`LlmAdapter` (C6) is the same adapter F2 introduced its concrete contract for — this feature adds
its own `draftBrief` request/response shape to that adapter, a sibling of F2's `extract`, not a
new adapter. `TrackerAdapter` (C3) is the first feature to actually call a Linear **mutation**
(F2/F1 only read/react to Linear-adjacent state) — its `createIssue` call is "as cheap as this spec
gets short of the PR loop" (brief), a thin wrapper over a native GraphQL mutation, but see the
idempotency-key note below (Edge Cases/API Contracts) — "thin" does not mean "unspecified."

**Upstream dependencies:** this feature cannot run before Extraction & Approval Queue ships
(`ItemApproved` is raised there) **and** cannot run before Project Playbook Setup ships (every
Project it drafts for needs a Playbook already in place — a read-only dependency, no schema
coupling). **Downstream:** F6 (Capacity-Aware Auto-Delegation) consumes `IssueReady` and later
writes `Issue.assignee_type`/`delegation_blocked_reason`; F4 (PR Loop) later writes
`Issue.pr_url`/`closed_at`/`tracker_status` via webhook. Neither is built by this spec — this spec
only creates the Issue row and leaves those fields at their defaults/null.

## 📝 Data Model

**IssueBrief** (new, owned by this spec)
| Field | Type | Multi | Required | Notes |
|---|---|---|---|---|
| id | uuid | no | yes (system) | |
| action_item_id | relation→ActionItem | no | yes, **unique** | a double-submit for the same Action Item is rejected by this uniqueness constraint (WF3 edge case 4), not silently duplicated |
| playbook_id | relation→Playbook | no | yes | **read reference only** — this spec never writes to `Playbook` (owned by the sibling Project Playbook Setup spec) |
| title | text | no | yes | |
| context_md | text | no | yes | |
| files_hint | text | yes | no | populated only when `Project.brief_repo_context_enabled = true`; always empty otherwise — an invariant, not a UI-layer omission (Q13) |
| acceptance_criteria | text | yes | yes, min 1 | |
| test_plan | text | no | yes | |
| branch_name | text | no | yes | rendered from `Playbook.branch_naming_pattern`; a **suggestion** stored as metadata — the actual branch is created by Cyrus when it picks up the delegated Issue (F6), not by this spec |
| dor_status | select(draft, ready, rejected) | no | yes (system) | |
| dor_checklist_results | json | no | yes (system) | `[{item: string, pass: boolean, note: string | null}]`, one entry per `Playbook.dor_checklist` item **as of the most recent evaluation** (draft or re-submission) — always reflects the Playbook's current content at evaluation time (see Edge Cases: Playbook-edit race) |
| tracker_sync_status | select(not_applicable, pending, failed) | no | yes (system) | default `not_applicable`; `pending`/`failed` only meaningful once `dor_status = ready` and Linear issue-creation hasn't succeeded yet |

**Issue** (new, owned by this spec — thin mirror; only the fields this spec itself writes)
| Field | Type | Required | Notes |
|---|---|---|---|
| tracker_issue_id | text | yes | Linear's id — immutable, primary key |
| project_id | relation→Project | yes | |
| issue_brief_id | relation→IssueBrief | yes, unique | |
| tracker_status | text | yes (system) | initial value mirrors Linear's default workflow state at creation; later updates via webhook are F4's job, not built here |
| assignee_type / assignee_id / delegation_blocked_reason | — | — | **not written by this spec** — left at their schema defaults (`null`/`none`) for F6 to populate |
| pr_url / closed_at | — | — | **not written by this spec** — left `null` for F4 |

### Domain invariants (this feature's scope)

- An `IssueBrief` is unique per `action_item_id` — a retried/double-click draft request is rejected,
  never silently duplicated (WF3 edge case 4).
- `Project.brief_repo_context_enabled = false` ⇒ `IssueBrief.files_hint` is always empty — checked
  at write time.
- `dor_status = ready` is set **only** when every entry in `dor_checklist_results` passes — a
  half-passing brief can never reach `ready` by any code path, including a re-submission that
  still fails one item.
- `IssueReady` (App Spec event, already defined) fires **only** when `dor_status = ready` **and**
  `Issue.tracker_issue_id` is assigned — this spec is the one that must actually honor that
  conjunction, not just inherit the definition.
- `TrackerAdapter.createIssue` is always called with `idempotency_key = issue_brief_id` (see Edge
  Cases) — never called without one.

### Domain events

| Event | Raised when | Reacted to by |
|---|---|---|
| `ItemApproved` | Consumed (not raised here) — from Extraction & Approval Queue, `kind = action_item` | Triggers `IssueBriefService.draftBrief` |
| `IssueReady` | `IssueBrief.dor_status = ready` **and** `Issue.tracker_issue_id` is set | F6 (scheduler) considers the Issue for delegation |

## 📝 API Contracts

Conceptual, not endpoint-literal:

- `CompleteBrief(issue_brief_id, edits: {title?, context_md?, acceptance_criteria?, test_plan?, branch_name?}) → IssueBrief`
  — owner fills/corrects fields on a `rejected` brief; re-runs DoR evaluation against the edited
  fields **and the Playbook's current content** (re-reads `Playbook.dor_checklist` at this moment,
  not the content that existed when the brief was first drafted) and re-submits for Issue creation
  if it now passes.
- `RetryIssueSync(issue_brief_id) → Issue` — owner-triggered manual retry on a `failed`
  `tracker_sync_status`. **Always passes the same `idempotency_key = issue_brief_id`** used on the
  original attempt — see the idempotency design below, not just a local null-check.
- Internal, not owner-facing: `LlmAdapter.draftBrief(action_item, playbook, file_hints?) →
  BriefDraft`, `TrackerAdapter.createIssue(title, body_md, idempotency_key) → tracker_issue_id`.

**`LlmAdapter.draftBrief` contract:**

```
Request:  { action_item: { summary_text, evidence_text: string[] },
            playbook: { dor_checklist: string[], branch_naming_pattern },
            file_hints: string[] | null }

Response: { title: string, context_md: string, acceptance_criteria: string[], test_plan: string,
            branch_name: string,
            dor_checklist_results: [{ item: string, pass: boolean, note: string | null }] }
```

A response that fails to parse against this shape is treated as a brief-drafting failure — one
automatic retry, then surfaced the same way an Issue-sync failure is (edge case 6), never silently
treated as "DoR rejected with zero checklist results."

**`renderIssueBody` contract — the template-merge step (added at review; previously only
asserted).** `Playbook.issue_brief_template` is a string with named placeholders:
`{{context}}`, `{{acceptance_criteria}}`, `{{test_plan}}`, `{{branch_name}}`. Rendering is plain
string substitution — each placeholder replaced with the corresponding `IssueBrief` field
(`acceptance_criteria`, a list, is joined as a markdown checklist) — **not** a second LLM call; the
LLM's job is drafting the field content, not formatting. `IssueBrief.title` is sent as the Linear
issue's title verbatim; the rendered template becomes the issue's description. A Playbook whose
template references an unknown placeholder leaves it untouched (literal text in the output) rather
than failing the render — a cosmetic Playbook-authoring mistake must never block Issue creation.

**Idempotency design for `createIssue` (added at review — the original "check `tracker_issue_id`
isn't set" claim doesn't survive the real failure mode: Linear creates the Issue but the success
response is lost to a timeout/crash, leaving `tracker_issue_id` null and `tracker_sync_status =
failed` even though creation *did* succeed upstream — a null-check before retry does nothing
there).** Every `createIssue` call — the original attempt and every `RetryIssueSync` — passes
`idempotency_key = issue_brief_id` as a Linear custom field (or embedded as a stable, parseable
marker in the issue description, e.g. `<!-- cadenza-brief: {issue_brief_id} -->`, whichever Linear's
actual API supports — a concrete implementation detail to confirm against Linear's GraphQL schema
at build time, not re-litigated here). Before any retry, `TrackerAdapter` first **searches** Linear
for an existing issue carrying that marker; if found, backfills `tracker_issue_id` from the match
instead of creating a second Issue. This is the actual mechanism the "no duplicate Issue on retry"
guarantee depends on — a local null-check alone was insufficient.

## 📝 UI/UX

- **Issue Brief review**: surfaced wherever the Action Item it came from is visible (the Approval
  Queue's approved-item detail, per F2's §3.5) — a `ready` brief shows its DoR checklist all
  green, a one-glance confirmation, not a form to fill. A `rejected` brief shows which checklist
  items failed with the LLM's own `note`, and editable fields pre-filled with its best attempt —
  completing it is correcting a draft, not starting from a blank page.
- **Sync-failure state**: same pattern as F2's extraction-failure banner — a visibly distinct
  "couldn't create the Linear Issue — retry" state, separate from "still pending."

No `Prototype:` reference — no design has been produced yet; `om-ux-design` can be invoked
separately once this spec is accepted.

## 📝 Edge Cases & Failure Scenarios

1. **The Project has no configured Playbook.** Structurally shouldn't happen once Project Playbook
   Setup ships (that spec's own empty-state UI covers discoverability) — if it somehow does (a
   deleted Playbook, a data-migration edge), the Action Item shows a `blocked: no Playbook` state
   rather than this spec silently failing to draft anything.
2. **The DoR checklist fails on the LLM's first draft** → `dor_status = rejected`; the Member uses
   `CompleteBrief` to fix the failing fields and re-submits; DoR is re-evaluated against the edit,
   not assumed to now pass. A brief that still fails after a Member's edit shows exactly which
   items still fail — never a generic "still not ready."
3. **`brief_repo_context_enabled = true` but the repo is unreachable/private, or GitHub rate-limits
   the search** → file-hint generation fails but the brief still drafts without hints; DoR
   evaluation is never blocked on this one optional field.
4. **A double-click/retry tries to draft two briefs for one Action Item** → rejected by the
   `action_item_id` uniqueness invariant; the Member is shown the existing brief, not a new blank
   one.
5. **Linear's API is down/rate-limited at Issue-creation time** → retried with backoff;
   `tracker_sync_status = pending`, flipping to `failed` with a manual-retry affordance if retries
   exhaust. A `failed` brief is never visually indistinguishable from a normal `ready` one (US-3.2).
   **The retry itself is idempotency-key-guarded** (API Contracts) — a retry after an
   actually-successful-but-unconfirmed creation backfills the existing Issue rather than duplicating
   it.
6. **The LLM call for `draftBrief` succeeds at the transport level but returns output that doesn't
   parse against the contract** (same pattern F2 added at its own review) → treated as a drafting
   failure: one automatic retry, then surfaced distinctly from "DoR rejected" — a genuinely
   malformed response must never look like a brief that was drafted and merely failed its
   checklist.
7. **A Member re-submits a brief via `CompleteBrief` after the Playbook's `dor_checklist` changed
   underneath it** (the owner edited the Playbook in the sibling spec while this brief sat
   `rejected`) → **resolved explicitly (added at review):** re-evaluation always reads the
   Playbook's **current** content, not a snapshot from the original draft. A Member may therefore
   see a checklist with different items than the one shown on the first draft — the expected,
   documented behavior (DoR reflects the team's current standard, not a frozen one), not a bug.
8. **An Issue is created in Linear, then the owner wants to change its acceptance criteria.** Out
   of this spec's scope by design: once `tracker_issue_id` exists, further edits happen in Linear
   directly — `IssueBrief`'s fields are a one-time draft input, not a live two-way sync.

## 📝 Risks & Impact Review

- **Hard-to-reverse:** the one real one-way door is Issue creation itself — once `tracker_issue_id`
  exists, this spec stops touching that Issue's content (edge case 8); that boundary is deliberate,
  not an oversight. The retry path is no longer a silent duplication risk (idempotency-key design,
  API Contracts).
- **Compatibility:** greenfield on top of two greenfield features — no existing contract to break.
  `LlmAdapter.draftBrief` and the `createIssue` idempotency-key contract are the two new surfaces
  worth protecting, since a provider/vendor swap (C6 or Linear itself) must not leak through them.
- **Sensitive data:** `IssueBrief.context_md`/`acceptance_criteria` are derived from Action Item
  summary + Evidence text, which already carries verbatim-meeting-content sensitivity (per F1/F2's
  own flags) — this spec sends that same content to the LLM a second time (a fresh `draftBrief`
  call) and, once an Issue is created, that content becomes visible inside Linear itself — a
  third-party system outside Cadenza's own retention/deletion sweep entirely. An approved Action
  Item's content persists in Linear indefinitely even after Cadenza's own
  `retention_days_transcripts` sweep deletes the source Transcript/Segments — worth stating in
  Workspace Settings copy, same spirit as F2's third-party-LLM note. **A third flow, missed in the
  first draft (added at review):** when repo-hint search is enabled, the Action Item's summary
  text — itself meeting-derived, potentially naming a client or an internal detail — is sent to
  GitHub's code-search API as a query string. This is a new third-party data flow distinct from the
  LLM and Linear ones, and should be named alongside them in the same Settings copy rather than
  left implicit.

## 📋 Phasing

Both stories ship together — not independently useful split, per Q1. One phase.

- **Phase 1 — drafting, DoR, Issue creation** (US-3.1, US-3.2): brief drafting with repo-hint
  opt-in, DoR evaluation and the manual-completion loop, Issue creation (idempotency-key-guarded),
  and sync-failure handling as one indivisible, independently shippable unit — on top of an
  already-existing Playbook (Project Playbook Setup, a separate prerequisite spec).

## 📋 Implementation Plan

### Phase 1: Drafting, DoR, Issue creation

1. **Brief-drafting trigger + `LlmAdapter.draftBrief` call.** React to `ItemApproved` (kind =
   `action_item`); read the Project's Playbook; call the adapter with the Action Item, Playbook
   fields, and file hints if enabled; persist a `draft`-equivalent `IssueBrief` row before
   evaluating DoR, so a malformed response (edge case 6) has a row to attach a `failed`-style state
   to rather than nothing. Test: an approved Action Item on a Project with a Playbook always
   produces exactly one `IssueBrief` row; a second approval attempt on the same Action Item is
   rejected by the uniqueness invariant; a simulated malformed/unparseable `draftBrief` response
   produces a distinct drafting-failure state after one retry, never a silent "DoR rejected with
   zero checklist results."
2. **Repo file hints (opt-in).** GitHub's read-only code-search API called only when
   `brief_repo_context_enabled = true`; failure/unreachable repo degrades to no hints, never blocks
   drafting. Test: a Project with the flag off never calls the search API; a Project with it on
   but an unreachable repo still produces a brief with empty `files_hint`.
3. **DoR evaluation + status.** Compute `dor_status` from `dor_checklist_results`; `ready` only
   when every item passes. Test: a brief where every checklist item passes reaches `ready`; one
   failing item anywhere in the list leaves it `rejected`, never `ready`.
4. **Manual completion loop.** `CompleteBrief` edits fields and re-runs DoR evaluation against the
   edited content **and the Playbook's current state**. Test: editing only the failing field and
   re-submitting can flip `rejected` → `ready`; a Playbook edited externally between the original
   draft and a re-submission is reflected in the re-evaluated `dor_checklist_results` (edge case 7).
5. **Template rendering.** `renderIssueBody` merges the drafted fields into
   `Playbook.issue_brief_template` via placeholder substitution. Test: a template with all known
   placeholders renders with every field substituted; an unknown placeholder in the template is
   left as literal text, not a rendering failure.
6. **Issue creation + idempotency-guarded sync-failure handling.** On `dor_status = ready`, call
   `TrackerAdapter.createIssue` with `idempotency_key = issue_brief_id`; on success set
   `tracker_issue_id`, clear `tracker_sync_status`, fire `IssueReady`; on failure retry with
   backoff then `tracker_sync_status = failed` with a manual-retry affordance (`RetryIssueSync`),
   which first searches for an existing Issue carrying the same idempotency key before ever calling
   create again. Test: a successful creation fires `IssueReady` exactly once, only after
   `tracker_issue_id` is actually set (never on `dor_status = ready` alone); a simulated persistent
   Linear failure leaves the brief visibly `failed` and retriable; a simulated "creation actually
   succeeded but the response was lost" case, followed by a manual retry, backfills the existing
   Issue rather than creating a duplicate.
