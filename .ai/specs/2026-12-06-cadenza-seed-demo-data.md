# Seed & Demo Data

## 📝 TLDR

Someone evaluating Cadenza — or the owner themself, testing after setup — needs to see the whole
pipeline working without first running a real meeting through it. This feature is a single seed
command that creates one `owner` user and realistic demo data spanning every Phase 1 entity
(F1–F4) across multiple lifecycle states, so the product is testable out of the box.

**No Open Questions gate for this spec.** Scope cohesion (US-0.1 the user, US-0.2 the data) is
trivially bundled — demo data with no owner to view it, or an owner with nothing to look at, are
both useless alone. Every other unknown the brief names is already resolved by the App Spec itself
(exactly one role to seed, the exact entity/state coverage list, the "Demo" marker convention).

**A scope boundary made concrete here, not newly decided (the brief already named it as a
non-goal):** US-0.2's success criteria, as written in the App Spec, include a demo `OutboundMessage`
in each channel and reference entities `Client`/`ClientContact` that no shipped spec creates a
management UI for. `OutboundMessage`'s table doesn't exist yet — it's owned by Client
Communications Loop (F7, Phase 3), which ships after this feature (Phase 1). This spec seeds
everything F1–F4 actually built and explicitly **defers** the `OutboundMessage` row to a follow-up
increment once F7 ships — consistent with the brief's own non-goal, just made literal against the
entities that exist today.

## 📝 Problem Statement

Without this feature, evaluating Cadenza means either reading source code or setting up a real
Google Calendar connection, a real meeting, and waiting for the whole pipeline to run once before
there's anything to look at. A single seed command removes that barrier entirely.

## 📝 Proposed Solution

A single idempotent seed command writes directly to Cadenza's own Postgres store — it does **not**
call any real external adapter (no live Vexa bot, no live Linear mutation, no live LLM call, no
live Gmail send). Every fabricated "external" identifier (a Linear issue id, a PR URL) is a clearly
fake placeholder, not a real vendor call — this is demo data, not a live run of the pipeline, and
must never attempt one.

**Safety design (the two failure paths the brief's own Phase 4 challenger gate already named,
given a concrete mechanism here):**
- A new field, `Workspace.is_demo_seed: boolean` (default `false`), marks the one Workspace this
  command is allowed to touch.
- **Precondition check, run before anything else, inside the same transaction** — **scoped at
  review to the entities an owner can actually name/create through the real product, not every
  table (see below):**
  - No `Workspace` row exists at all → proceed (fresh install).
  - Exactly one `Workspace` exists, `is_demo_seed = true`, and every `Project`/`Client` row inside
    it carries the "Demo" marker in its name → **idempotent no-op**: log "already seeded," make no
    writes, exit successfully (not an error — re-running is expected to be safe).
  - Anything else (a `Workspace` exists with `is_demo_seed = false`, or a demo Workspace exists but
    contains a `Project`/`Client` without the "Demo" marker — real data the owner added since
    seeding) → **refuse** with a clear, specific error naming which condition triggered it, and
    make zero writes.
- **Why only `Project`/`Client` are scanned (corrected at review — the original design said "every
  row," which doesn't hold up):** most of the entities this feature seeds — `Transcript`,
  `Segment`, `ExtractionRun`, `SpeakerMapping`, `RecordingConsent`, `IssueBrief`, `Issue` — have no
  display name to carry a "Demo" marker at all, and in MVP (single `owner` role, Q5) none of them
  can be created directly by a human through the product independent of a Project — they're always
  children, reached via a `project_id` foreign-key chain from a Meeting or an Action Item. `Project`
  and `Client` are the two entities an owner actually names and creates fresh through the real UI;
  checking those two is sufficient to detect "the owner has started using this Workspace for real,"
  without needing an unbuildable per-row scan across tables that have nothing to scan.
- The entire seed run — Workspace, Member, every demo entity — is one transaction. An interrupted
  run (process killed mid-seed) leaves either nothing or everything, never a partial Workspace a
  future run's precondition check would misclassify.

## 📝 Architecture

```
seed:demo command ──▶ precondition check (one transaction, read-only probe first)
                              │
                    empty DB ─┼─ already-seeded (no-op, exit 0) ─┼─ real/mixed data (refuse, exit ≠0)
                              │
                    proceed, single transaction:
                    Workspace(is_demo_seed=true) → Member(owner, random password, logged once)
                    → Client/ClientContact → Project(+ Playbook via Project Playbook Setup's
                      CreatePlaybook) → Meetings (3, varied lifecycle) → Transcript/Segments
                      → ExtractionRun/ExtractedItems (varied status/kind) → SpeakerMapping/
                      Provisional Contact (one Unowned item) → IssueBrief/Issue (one delegated,
                      one with a merged PR, one blocked on `pending_manual_review`)
                    → commit
```

This feature has no adapter of its own and calls none — it is a direct writer against the schemas
F1–F4 already define. It is the **only** feature in the App Spec that touches every other Phase 1
feature's entities without going through any of their own services/events (`MeetingCaptured`,
`ItemApproved`, `IssueReady` are never fired by this script — the rows are inserted already in
their target end-state, not produced by replaying the real pipeline). This is deliberate: seeding
is a fixture, not an integration test.

## 📝 Data Model

**Workspace** (extends App Spec §1.4 — one new field)
| Field | Type | Required | Notes |
|---|---|---|---|
| is_demo_seed | boolean | yes | **new, added here** — default `false`; `true` only for the one Workspace this command creates. The precondition check's own marker, distinct from the "Demo" naming convention used on individual rows |

No other new entities. Every other row this feature creates uses the exact schemas F1 (Meeting,
RecordingConsent, Transcript, Segment), F2 (ExtractionRun, ExtractedItem + kind extensions,
SpeakerMapping, Client/ClientContact), the Project Playbook Setup spec (Playbook), Agent-Ready
Issue Creation (IssueBrief, `Issue`'s core fields), and PR Loop to Gated Merge (`Issue`'s
PR-tracking fields) already define — this spec adds no fields to any of them.

**Correction made at review — `Issue.assignee_type`/`assignee_id`/`delegation_blocked_reason`
attribution.** These fields are **defined** by Agent-Ready Issue Creation's schema but that spec
explicitly leaves them unwritten ("for F6 to populate"), and F6 (Capacity-Aware Auto-Delegation) is
still only a brief — no spec, no built logic, exists for it yet. This is not a blocker for seeding
a "delegated" Issue example: this feature already bypasses every feature's live service layer by
design (Architecture, above) and writes valid end-states directly — the same reasoning applies
here, it just needs to be said explicitly rather than mis-cited as "F3/F4's" job. **Two invariants
this direct write must still satisfy, since bypassing the service layer doesn't bypass the data
layer's own invariants:** `assignee_type = coding_agent` is only legal when
`Project.coding_agent_provisioned = true` (App Spec §1.4) — the demo Project sets this `true`; and
an `ActionItem` can't be delegated while its `IssueBrief.dor_status ≠ ready` — the seeded
"delegated" Issue's `IssueBrief` is seeded with `dor_status = ready`, not left at a default.

### Demo dataset (the concrete coverage US-0.2 requires, mapped to existing fields)

| Entity | Coverage seeded |
|---|---|
| Member | One `owner`, email `owner@demo.local` (documented pattern), a freshly-generated password logged to console once, never stored in plaintext |
| Client / ClientContact | One demo Client, one resolved (non-provisional) demo Client Contact |
| Project | One demo Project, `coding_agent_provisioned = true` (needed by the delegated Issue example below), with a demo Playbook (via `CreatePlaybook`, `source = workspace_setting`, `review_gate_rule = human_approval` — the only legal value while `Workspace.agent_reviewer_capability_enabled` stays at its default `false`, stated explicitly rather than left to an implementer's default choice) |
| Meeting | Three: (1) `assigned`, captured, triaged — its Transcript has `quality_flag = low_confidence`, feeding the Extracted Items below; (2) `unassigned` (awaiting assignment, `project_id = null`); (3) `not_captured`, `not_captured_reason = lobby_timeout` |
| ExtractedItem | From Meeting 1's `ExtractionRun`: one `pending_approval`, one `approved`, one `rejected`, one `merged_into_existing` (+ its target), one `action_item` with `owner_resolution_status = unowned` (a fresh Provisional Contact), one `client_question` with `answer_status = answered` **and a resolved (non-null) `client_contact_id`** — made explicit at review, since the schema would otherwise also permit an answered-but-unresolved row, which is semantically odd for demo data |
| IssueBrief / Issue | Three, correcting the review's finding that two examples never showed an actually-blocked state (the one case most relevant to the Needs-Your-Call Queue): (1) `delegated` — `assignee_type = coding_agent`, `delegation_blocked_reason = none`, a fabricated `tracker_issue_id`, `IssueBrief.dor_status = ready`; (2) a merged PR — `pr_state = merged`, a fabricated `pr_url`, `tracker_status = Done`, `closed_at` set; (3) **blocked** — `delegation_blocked_reason = pending_manual_review` (a client-facing Action Item, never auto-delegated), `assignee_type = null`, surfaced in the Needs-Your-Call Queue once that UI exists |
| `OutboundMessage` | **Not seeded** — the table doesn't exist until F7 ships (see TLDR); this row is a documented gap for a follow-up increment, not an oversight |

Every seeded `Project`/`Client`/`ClientContact` display name contains the literal string "Demo"
(e.g. "Demo Agency Client," "Demo Website Redesign") — the content-level marker the precondition
check actually scans for (`Project`/`Client`, per the corrected design above). Other seeded rows
(Meetings, Issues, etc.) are given human-readable demo-flavored labels where they have one, but
are not part of the marker scan itself — they're trusted transitively via their FK chain to a
marked `Project`.

## 📝 API Contracts

- `SeedDemoData() → { workspace_id, owner_email, owner_password }` (console command, not an
  owner-facing API) — runs the full precondition-check-then-seed sequence above; prints
  `owner_email`/`owner_password` to the console on a fresh seed, prints "already seeded, no
  changes made" on the idempotent no-op path, and exits non-zero with a specific message on
  refusal.

## 📝 UI/UX

None — no new screen. Demo data appears through F1–F4's existing pages once seeded; this feature
does not build a management or reset UI (brief's own non-goal).

## 📝 Edge Cases & Failure Scenarios

1. **The seed run is interrupted partway** (process killed after the Workspace row commits but
   before Member creation, for example) → the single-transaction design means this can't happen as
   a partial commit — either the whole transaction lands or none of it does. A re-run after a true
   crash (transaction never committed) sees an empty database and proceeds as a fresh seed, not a
   "half-seeded, now corrupt" state.
2. **The command is re-run against an already-seeded, untouched demo Workspace.** Idempotent no-op
   — logs "already seeded," makes zero writes, exits successfully. Running it in a CI smoke-test
   loop is safe.
3. **The command is re-run after the owner has created a real Project or Client inside the demo
   Workspace** (no "Demo" marker in its name) → refused, zero writes — the `Project`/`Client`
   marker scan catches it, not just the Workspace-level flag. A real Meeting/Issue/etc. the owner
   creates is always reached through a Project first (MVP has no other entry point), so scanning
   just those two roots is sufficient — it isn't a narrower guarantee than scanning everything,
   just a buildable one (corrected at review).
4. **The command is run against a database that already has real, non-demo data** (the owner set
   up Cadenza for actual use, no demo Workspace was ever created) → refused with "target database
   not empty," zero writes — never silently creates a second Workspace alongside real data.
5. **An owner renames the demo Project or Client to remove the "Demo" marker, then re-runs the
   seed command.** The scan now sees a `Project`/`Client` without the marker inside an
   `is_demo_seed` Workspace → treated identically to edge case 3 (refused) — the mechanism can't
   distinguish "the owner renamed a seeded row" from "the owner added new real content"; both are
   real user intent the seed command must never overwrite, so treating them the same is the safe
   default, not a gap.
6. **A future feature's entity (`OutboundMessage`, once F7 ships) is never covered by this
   version's dataset.** Explicit, documented gap (see TLDR/Data Model) — a follow-up increment
   extends this same seed script once `OutboundMessage`'s schema exists, rather than this spec
   inventing a schema for an entity it doesn't own.

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none — this feature never deletes anything; its only failure modes are
  "refuses to write" states, which are the safe direction by construction.
- **Compatibility:** this feature is a **consumer** of every other Phase 1 spec's schema, not a
  producer of new public contracts (aside from `Workspace.is_demo_seed`) — the real risk is
  **drift**: if a future change to any F1–F4 entity's required fields isn't mirrored here, the seed
  script breaks. Worth a note for whoever builds this: the seed script's own test (Implementation
  Plan, step 2) should run against the actual current schema, not a frozen copy, so drift surfaces
  immediately as a failing test rather than a silent runtime error in a demo environment.
- **Sensitive data:** the seeded password is generated fresh and logged once, not hardcoded in the
  script or committed anywhere — a self-hoster who doesn't change it after first login is making
  their own risk tradeoff on a self-hosted demo instance, not something this feature can prevent
  further than "don't ship a world-guessable default."

## 📋 Phasing

Single phase — both stories (US-0.1, US-0.2) ship as one seed command; splitting "seed the user"
from "seed the data" would leave either half meaningless alone (Problem Statement/TLDR).

- **Phase 1 — Seed command** (US-0.1, US-0.2): the whole feature.

## 📋 Implementation Plan

### Phase 1: Seed command

1. **Precondition check + `is_demo_seed` field.** Add the field; implement the check as two
   distinct read-only probes before the write transaction opens, run in order (split at review —
   they're different query shapes, not one test). Test each separately:
   - **1a. Workspace-existence probe:** a single `SELECT` on `Workspace`. Test: an empty database
     (no `Workspace` row) → proceeds. Any `Workspace` existing at all moves to 1b, never proceeds
     directly.
   - **1b. Project/Client marker scan** (only reached when a `Workspace` exists): requires exactly
     one `Workspace` with `is_demo_seed = true` AND every `Project`/`Client` row inside it carrying
     the "Demo" marker. Test: one clean demo Workspace (`is_demo_seed = true`, every Project/Client
     marked) → no-ops; a demo Workspace with one unmarked Project or Client → refuses; any
     `Workspace` with `is_demo_seed = false` (or more than one `Workspace` at all) → refuses. All
     refusal paths produce zero writes.
2. **Seed transaction.** Write the full demo dataset (table above) in one transaction, including a
   freshly-generated owner password logged once to console. Test: running the command against an
   empty database produces every entity/status combination the dataset table lists (one assertion
   per row in that table); a simulated mid-transaction failure (e.g. a forced error after the
   Project is created but before Meetings) leaves zero rows behind, not a partial Workspace.
3. **Idempotency + real-data-refusal integration test.** Running the full command twice in a row
   against a fresh database succeeds once, then no-ops; running it a third time after manually
   inserting one non-"Demo"-named Project into that same Workspace refuses. Test: exactly the three
   outcomes above, end to end, not just the unit-level precondition check from step 1.
