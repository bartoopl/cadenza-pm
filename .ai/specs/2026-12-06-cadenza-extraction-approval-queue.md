# Extraction & Approval Queue

## 📝 TLDR

Today, turning a captured meeting Transcript (`2026-12-06-cadenza-meeting-capture-consent.md`)
into anything actionable means someone re-watching or re-reading it and manually writing down
decisions, tasks, client questions, and risks — 30–60 minutes of triage per meeting, for items
written for a human, not for a coding agent. This feature proposes an LLM extraction pass that
turns a `ready` Transcript into Evidence-linked candidate items (Decisions, Action Items, Client
Questions, Risks), resolves each item's speaker to a known Member or Client Contact, and routes
every item through a human-in-the-loop Approval Queue — nothing proceeds to the tracker or the
client without a deliberate verdict. This is Cadenza's core differentiating IP: no integrated
block (Vexa, Linear, Gmail) offers an evidence-linked human-review inbox for extracted meeting
content.

**Scope note (resolved at the gate, confirmed by the requester — Q1: a).** Unlike the Meeting
Capture split, this spec keeps all five WF2 stories (US-2.1–2.5) together: they all operate on the
same `ExtractedItem`/`ExtractionRun` lifecycle feeding the same `/queue` page, and none has
standalone value without the others (Auto Mode is meaningless without the manual review path it
skips; extraction-failure notification exists only to protect the queue's "silence" guarantee).

## 📝 Problem Statement

A PM re-watching a recording or re-reading rough notes to produce decisions, tasks, client
questions, and risks is slow (today: 30–60 min per meeting) and produces items written for a human
to read and act on, not for a coding agent to execute. Cadenza's App Spec
(`.ai/specs/2026-12-06-app-spec-cadenza.md`, WF2) sets the target: review time drops to 5–10
minutes per meeting, driving K1 (meeting → Linear lead time, ≤ 1 h), K5 (approval-acceptance
rate — the anti-hallucination guardrail's real-world proxy), and K6 (unowned-item rate — speaker-
attribution quality).

The anti-hallucination invariant (X4, already in the App Spec's domain model) is the hard
constraint this entire feature exists to serve: an `ExtractedItem` with zero
`evidence_segment_ids` must never be created, and every item the Member sees must show its source
quote inline, never behind a click. A time-pressured PM rubber-stamping an unreviewed queue would
defeat the whole guardrail — this spec's UI design treats that as the central risk to design
against, not an incidental nicety.

## 📝 Proposed Solution

**Pipeline:** `Transcript.status = ready` (fired as `MeetingCaptured`) → an `ExtractionRun` starts
→ the LLM (behind `LlmAdapter`, C6) is given the Transcript's Segments and returns structured
candidate items, each required to cite one or more Segments as Evidence → Speaker Mapping resolves
each item's associated Segment speaker to a Member or Client Contact → `ExtractionRunCompleted`
fires → items land in the Approval Queue, partitioned into the Unowned Queue where owner/speaker
is unresolved → the Member reviews each: approve / edit-and-approve / reject / merge-into-existing
→ approved items hand off per kind (`action_item` → Agent-Ready Issue Creation, F3;
`client_question` → batched by the Client Communications Loop, F7; `decision`/`risk` → terminal in
MVP).

**Speaker resolution does not depend on the meeting-bot vendor correlating speakers to
identities.** Vexa's transcript API returns only a raw `speaker_label` (a display name string, no
participant metadata) — this session's tooling could not re-verify that against Vexa's live docs
(network access was denied; see Risks), but the design does not need it either way: resolution is
Cadenza's own logic, matching the raw `speaker_label` against the Meeting's calendar attendee list
(name + e-mail) fetched **on demand, by this feature, via `CalendarAdapter` (C2)** — **correction
made at review:** the upstream Meeting Capture & Consent spec's `Meeting` entity has no persisted
attendee-list field (only `calendar_event_id`, scheduling fields, `bot_status`); this spec does not
assume one exists. Instead, `SpeakerResolutionService` calls a new `CalendarAdapter` method,
`getAttendees(calendar_event_id) → [{name, email}]`, fetched fresh at extraction time — one more
method on the already-sanctioned C2 extension point, not a schema change to the upstream Meeting
entity. A match against a returned attendee with an email yields `signature_confidence =
email_matched`; no match (a phone dial-in, a walk-in guest not on the invite, a garbled label, or
the Calendar API being unreachable — Edge Case 11 below) yields `name_only`, or — on true
first-contact — creates a Provisional Contact stub. This also resolves **Q-NB14 #3** from the App
Spec for this feature's purposes: the open question was whether Vexa correlates speakers to
calendar identity; the answer is that this feature doesn't route through Vexa for that at all.

**On Linear Triage (Q-NB14 #1):** the brief flagged Linear's native Triage inbox as a possible
shrink of this feature's scope. Triage is Linear's inbox for incoming **Issues** (e.g. from a
GitHub/Sentry/API integration) awaiting a human to accept or decline them into a project — it has
no concept of the four `ExtractedItem` kinds this queue reviews (only one, Action Items, ever
becomes an Issue — Decisions, Risks, and Client Questions never do), no inline-evidence-quote
requirement, and no merge-duplicate action across non-issue content. This session's tooling could
not re-fetch Linear's docs live to double-check (see Risks), so this is a reasoned architectural
judgment from Triage's well-known public scope, not a freshly grounded fact — flagged as
**Q-NB16** below for the team to confirm before Phase 1 implementation starts, same spirit as the
App Spec's own `docs-only` convention. Either way, per the brief's own analysis, Triage could at
most absorb the Action-Item-to-Issue slice already owned by F3, not this feature's own Decision /
Risk / Client Question review surface — so this spec proceeds as scoped regardless of the answer.

## 📝 Architecture

```
Transcript.status = ready ──▶ MeetingCaptured event ──▶ ExtractionService
                                                              │
                                        LlmAdapter.extract(segments) ──▶ candidate items
                                        (each candidate without Evidence is discarded, never persisted — X4)
                                                              │
                                        SpeakerResolutionService
                                        (match speaker_label ↔ Meeting attendees from CalendarAdapter)
                                        ──▶ resolved (Member/ClientContact) | new ProvisionalContact
                                                              │
                                        persist ExtractedItem (+ kind extension) rows
                                                              │
                                        ExtractionRunCompleted event ──▶ notifies Member (in-app)
                                        ──▶ (consumed by F7: auto-drafts a meeting_summary — not this spec's job to build)
                                                              │
                                        Approval Queue UI (/queue) ──▶ Member verdict
                                        approve / edit-and-approve / reject / merge-into-existing
                                                              │
                                        ItemApproved event ──▶ action_item → F3 (Agent-Ready Issue Creation)
                                                           ──▶ client_question → F7 (batched)
                                                           ──▶ decision/risk → terminal in MVP
```

`LlmAdapter` (App Spec §0 C6) is the sanctioned extension point — provider-agnostic
(Anthropic/OpenAI/local), swappable without touching `ExtractionService`. This feature is the
first consumer of `LlmAdapter`; its prompt/parsing contract (below) becomes the shared contract
F7 reuses for its own LLM calls (meeting summaries, progress reports), per the App Spec's gap-
matrix note that WF6 "reuses WF2's LLM plumbing."

**Upstream dependency:** this feature cannot run before Meeting Capture & Consent ships —
`MeetingCaptured`/`Transcript.status = ready` is produced there. **Downstream:** F3 and F7 consume
this feature's `ItemApproved` event; neither is built by this spec.

**New reference data this spec introduces (not previously created by any shipped spec):** a
minimal `Client`/`ClientContact` table, scoped to exactly what Provisional Contact resolution
needs (id, name, email, `provisional`). Full Client/Project-settings management (an owner
pre-registering a known contact ahead of time, editing a Client's name) is **out of this spec's
scope** — assumed to be basic reference-data entry wherever Project settings land, not a reviewed
workflow of its own.

## 📝 Data Model

All entities below are defined in the App Spec §1.4; reproduced here with this feature's exact
field set and migration ownership.

**ExtractionRun** (new, owned by this spec)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| meeting_id | relation→Meeting | yes | |
| llm_provider / llm_model | text | yes | C6 |
| status | select(running, completed, failed) | yes (system) | |
| started_at / completed_at | datetime | system | |

**ExtractedItem** (new, owned by this spec — base fields shared by all four kinds)
| Field | Type | Multi | Required | Notes |
|---|---|---|---|---|
| id | uuid | no | yes (system) | |
| extraction_run_id | relation→ExtractionRun | no | yes | |
| project_id | relation→Project | no | yes | denormalized from the Meeting for querying |
| kind | select(decision, action_item, client_question, risk) | no | yes | |
| summary_text | text | no | yes | editable by a Member during edit-and-approve |
| llm_original_summary_text | text | no | yes (system) | immutable snapshot of the LLM's original wording, kept even after a human edits `summary_text` — without it an `edited_approved` item loses all trace of what the model actually said |
| evidence_segment_ids | relation→Segment | yes | yes, min 1 | **hard invariant (X4), enforced before the row exists:** a candidate with zero Evidence is discarded by `ExtractionService`, never persisted |
| confidence | float (0–1) | no | no | from the LLM's own self-reported confidence, if the model provides one |
| status | select(pending_approval, approved, edited_approved, rejected, merged_into_existing) | no | yes (system) | |
| merged_into_item_id | relation→ExtractedItem | no | conditional | required when `status = merged_into_existing`; always shares `extraction_run_id` with its target — enforced at write time, not left as prose (the exact gap the Phase-1 App Spec challenger gate caught) |
| approval_mode | select(manual, auto) | no | yes (system) | `auto` only legal when `kind = action_item` **and** `is_client_facing = false` — checked at the moment of approval, not cached |
| approved_by | relation→Member | no | conditional | required when `approval_mode = manual`; always `null` when `auto` |
| approved_at | datetime | no | conditional | set by the approving Member, or by the system the instant the auto-approval rule evaluates true |

**ActionItem** (kind-specific extension)
| Field | Type | Required | Notes |
|---|---|---|---|
| owner_member_id | relation→Member | no | null until Speaker Mapping + manual assignment resolve it |
| owner_resolution_status | select(resolved, unowned) | yes (system) | `unowned` routes to the Unowned Queue |
| is_client_facing | boolean | yes (system, human-editable) | LLM proposes at extraction, **defaults to `true` whenever ambiguous** (conservative — never silently internal); a human may flip `true → false`; the system never flips `false → true` on its own |
| resulting_issue_id | relation→Issue | no | set by F3, not this spec |

**ClientQuestion** (kind-specific extension)
| Field | Type | Required | Notes |
|---|---|---|---|
| client_contact_id | relation→ClientContact | no | null until resolved |
| answer_status | select(unanswered, answered) | yes (system) | tracked here; batching/sending is F7's job |
| answered_at | datetime | no | |
| sla_hours | integer | yes | default 48 (feeds K4, owned by F7) |

**Risk** (kind-specific extension)
| Field | Type | Required | Notes |
|---|---|---|---|
| severity | select(low, medium, high) | yes | |

**Decision** (kind-specific extension)
| Field | Type | Required | Notes |
|---|---|---|---|
| spawned_action_item_ids | relation→ActionItem | no | forward link when a Decision produces follow-up Action Items — **not populated by this spec (added at review):** no mechanism here ever writes it; a Decision and any later Action Item it motivates are two independent extraction results unless/until a future spec adds an explicit "spawn from Decision" action. Kept in the schema for forward compatibility with that future spec, not dead by oversight |

**SpeakerMapping** (new, owned by this spec)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| workspace_id | relation→Workspace | yes | |
| speaker_signature | text | yes | **normalization (defined at review):** lowercase, trim whitespace, collapse internal whitespace, strip diacritics (`é`→`e`) before matching — no nickname/alias resolution in MVP (a label of "Bob" will not match a calendar attendee named "Robert"; that case falls through to `name_only`/Provisional Contact, which is the safe failure direction). Plus the matched calendar e-mail when available — **never** a voiceprint |
| signature_confidence | select(email_matched, name_only) | yes (system) | `name_only` when the raw `speaker_label` couldn't be matched to a Meeting attendee (phone dial-in, unlisted guest, garbled label). A `name_only` mapping is **never auto-reused** across meetings — a human re-confirms it every time, bounding the collision risk of two people sharing a display name |
| resolves_to_type | select(member, client_contact, provisional_contact) | yes | `provisional_contact` is the first-encounter case |
| resolves_to_id | relation→Member \| ClientContact | yes | |
| confirmed_by | relation→Member | yes | the human who confirmed this mapping once |
| confirmed_at | datetime | yes (system) | |

**Client** (new, minimal — out-of-scope management UI per Architecture note above)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| workspace_id | relation→Workspace | yes | |
| name | text | yes | |

**ClientContact** (new, minimal)
| Field | Type | Required | Notes |
|---|---|---|---|
| id | uuid | yes (system) | |
| client_id | relation→Client | yes | |
| name | text | yes | |
| email | text | conditional | required unless `provisional = true`; unique within Client when set |
| provisional | boolean | yes | default `false`; `true` for a stub auto-created on first-seen-speaker, until a human confirms/merges it with a real contact or discards it |

### Domain invariants (this feature's scope)

- An `ExtractedItem` with zero `evidence_segment_ids` is never created (X4) — enforced in
  `ExtractionService` before the row exists, not as a UI-layer filter on an already-bad row.
- `ExtractedItem.status = merged_into_existing` always carries a `merged_into_item_id`, and that
  target always shares `extraction_run_id` with the merged item — a cross-meeting merge is
  rejected at the data layer, with a clear message, not silently allowed then confusing WF3.
- `approval_mode = auto` is only legal when `kind = action_item` **and** `is_client_facing =
  false` — re-checked at the moment of approval, so a human's `true → false` correction is always
  honored before any auto-approval could fire on a stale read.
- **An item cannot be approved (manually or via Auto Mode), edited-and-approved, or merged while
  its owner/speaker resolution is `unowned`** (Q2: **a**, confirmed at the gate) — one guardrail
  covering all three verdicts, not a special case for approve alone. The merge action was the one
  verdict this invariant hadn't been pinned to before this spec; it now is.
- `ClientContact.provisional = false` always has an `email`.

### Domain events

| Event | Raised when | Reacted to by |
|---|---|---|
| `MeetingCaptured` | Consumed (not raised here) — `Transcript.status = ready`, from the Meeting Capture feature | Starts an `ExtractionRun` |
| `ExtractionRunCompleted` | `ExtractionRun.status = completed` | Notifies the Member in-app; F7 (not this spec) auto-drafts a `meeting_summary` |
| `ItemApproved` | `ExtractedItem.status` becomes `approved` / `edited_approved` | F3 for `action_item`; F7 batches `client_question`; nothing further for `decision`/`risk` |

## 📝 API Contracts

Conceptual, not endpoint-literal (no framework chosen yet, per the Meeting Capture spec's same
note):

- `ReviewItem(item_id, verdict: approve | edit_and_approve(new_text) | reject | merge_into(target_item_id)) → ExtractedItem`
  — rejected (422-equivalent) if `owner_resolution_status = unowned` for any verdict other than a
  future resolve action; rejected if `merge_into` targets an item from a different
  `extraction_run_id`, or one not in `pending_approval`.
- `ResolveUnowned(item_id, assign: member_id | provisional_contact_id, confirm_as?: {name, email}) → ExtractedItem`
  — assigns an existing Member, or confirms a Provisional Contact with a real name/email (clearing
  `provisional`), or merges it into an existing Client Contact.
- `RetryExtraction(meeting_id) → ExtractionRun` — owner-triggered manual retry on a `failed` run;
  starts a fresh `ExtractionRun`, leaves the failed one as historical record.
- `SetAutoMode(project_id, enabled: boolean) → Project` — owner-only, Project-level toggle.
- `ReopenItem(item_id) → ExtractedItem` — **added at review** (see Risks: no correction path
  existed for a misclick). Reverts `approved` / `edited_approved` / `merged_into_existing` back to
  `pending_approval`. Rejected (422-equivalent) once an irreversible downstream effect has already
  happened: an `action_item` with `resulting_issue_id` already set (the Issue exists in Linear —
  fix it there, F3's territory, not here) or a `client_question` already batched into a sent/
  drafted `OutboundMessage` (F7's territory). A `merged_into_existing` item reopens by clearing
  `merged_into_item_id` and restoring `pending_approval` — safe unconditionally, since a merged
  item never has downstream effects of its own (only its target does).
- Internal, not owner-facing: `SpeakerResolutionService.resolve(speaker_label, attendees) →
  SpeakerMapping`.

**`LlmAdapter.extract(segments) → ExtractionResult` — the concrete contract (added at review; was
previously only an informal aside in the Implementation Plan):**

```
Request:  { segments: [{ id, speaker_label, start_offset_ms, end_offset_ms, text }] }

Response: { items: [{
              kind: "decision" | "action_item" | "client_question" | "risk",
              summary_text: string,
              evidence_segment_ids: string[],   // min 1 — see invariant below
              confidence: number | null,         // 0–1, optional
              // kind = action_item only:
              is_client_facing: boolean | null,  // LLM's best guess; null ⇒ treated as true (ambiguous-defaults-true)
              // kind = risk only:
              severity: "low" | "medium" | "high" | null  // null ⇒ defaults to "medium"
            }] }
```

Parsing contract: a response that fails to parse as this shape at all (malformed JSON, wrong
types, missing required keys) is **not** silently dropped or treated as "zero items" — see Edge
Case 12 (new). Any individual `item` with `evidence_segment_ids` empty, or citing an id not in the
request's `segments`, is discarded before persistence (X4); a malformed envelope fails the whole
run. This is the same contract F7 will reuse for its own `LlmAdapter` calls (meeting summaries,
progress reports), per the App Spec's note that WF6 "reuses WF2's LLM plumbing" — F7 must define
its own `kind`-shaped response, not retrofit this one.

## 📝 UI/UX

- **Approval Queue** (`/queue`, default landing page, owner): every `ExtractedItem` across
  Projects in `pending_approval`, newest-run-first but **age-sorted with a visible backlog
  indicator** (WF2 edge case 5 — nothing auto-expires, so a growing, unattended queue must be
  visible, not just technically non-destructive). Evidence snippet always shown inline, never
  behind a click (WF2 edge case 2's core guardrail). One-click approve / edit / reject / merge.
  Items whose source Transcript was `quality_flag = low_confidence` show a persistent "partial
  transcript" banner, not buried back in the Meeting record.
- **Unowned Queue** (partition of the same page): items blocked pending owner/speaker resolution,
  with an inline "why is this blocked" message distinct from plain "pending review" (WF2 edge case
  4) — a client-facing, unowned item is doubly flagged, not hidden behind one generic blocked
  state.
- **Merge flow**: pick "merge into," select only from items in the same meeting/run — the UI
  itself only ever offers same-run candidates, so the backend rejection (Architecture/invariants)
  is a defense-in-depth backstop, not the only guard a Member ever hits.
- **Auto Mode toggle**: a Project-settings switch (`/projects/:id`), plainly labeled "only applies
  to internal, non-client-facing Action Items" next to it — not a separate hidden settings page.
  Auto-approved items still show up in the queue's approved history (filterable), never hidden,
  so an owner auditing later sees exactly what was skipped and why.
- **Extraction-failure state**: on the Meeting detail page, a visibly distinct banner ("extraction
  failed — retry") separate from "0 items found," with a one-click manual retry.

No `Prototype:` reference — no design has been produced yet; `om-ux-design` can be invoked
separately once this spec is accepted.

## 📝 Edge Cases & Failure Scenarios

1. **The `ExtractionRun` fails** (LLM API error/timeout) → one automatic retry, then surfaced as
   `failed`, visibly distinct from a `completed` run that legitimately produced zero items (US-
   2.4). Owner notified either way. Manual retry available from the Meeting page; if that also
   fails, the Meeting stays visibly `failed` and retriable — never silently reverting to looking
   like a normal zero-item meeting.
2. **The LLM cites a real Segment that doesn't actually support its claim** (structurally valid
   Evidence, semantically wrong) → the Member rejects it at review. Sustained rejection for one
   `kind` is an operational signal to tune the prompt, not a new mechanism this spec builds.
3. **Two items from the same run restate the same decision** → merge, per the invariant above.
   Cross-meeting merge attempts are rejected with a clear message, not a silent no-op.
4. **An Action Item is both unowned and client-facing** → blocked in the Unowned Queue regardless
   of Auto Mode (already true by the `is_client_facing` invariant) until a human assigns an owner.
5. **The Member doesn't open the queue for days** → items accumulate, nothing auto-expires (never
   silently dropped), but K1 quietly breaks — mitigated by the age-sorted queue and backlog
   indicator (UI/UX above), not by a new domain mechanism.
6. **A speaker's raw label can't be matched to any Meeting attendee** (phone dial-in, unlisted
   guest) → `signature_confidence = name_only` or a brand-new Provisional Contact; never silently
   guessed as an existing Member or Contact — collision risk (two "Johns") is bounded by requiring
   a human re-confirmation every time a `name_only` mapping would otherwise be reused.
7. **The source Transcript was `quality_flag = low_confidence`** → every item from that run
   carries the warning forward into the queue (UI/UX above) — the Member must never approve a
   possibly-incomplete item with the same unearned confidence as a complete one.
8. **An owner tries to merge an item still in the Unowned Queue** (Q2) → rejected with the same
   inline message as a blocked approve attempt — resolve ownership first.
9. **A Member disables Auto Mode mid-stream** → only future items are affected; anything already
   auto-approved stays approved, nothing is retroactively un-approved (US-2.5).
10. **An `ExtractionRun` for a Meeting with zero Segments** (an edge of edge case 1 — a Transcript
    reached `ready` but is effectively empty, e.g. a meeting that was all silence) → treated
    identically to "legitimately produced zero items," not as a failure; the Member sees an empty
    result for that meeting, not a `failed` state, since nothing technically went wrong.
11. **`CalendarAdapter.getAttendees()` is unreachable or errors at resolution time** (added at
    review — distinct from edge case 1, which is about the *LLM* call) → treated as "no match,"
    the same as a phone dial-in: the item gets `name_only`/a Provisional Contact rather than
    blocking the whole `ExtractionRun`. Extraction must never fail solely because the Calendar API
    had a transient hiccup — degrade to the existing unmatched-speaker path, not a new failure mode.
12. **The LLM call succeeds (no API error/timeout) but returns output that fails to parse against
    the `ExtractionResult` contract** (added at review — distinct from edge case 2, which is about
    *correctly-shaped but semantically wrong* output) → treated the same as an API failure: counts
    toward the one-automatic-retry budget, then `ExtractionRun.status = failed` if retries are
    exhausted. A parse failure must never be silently treated as "zero items extracted" (that
    would be indistinguishable from US-2.4's original failure mode, just one layer deeper).

## 📝 Risks & Impact Review

- **Hard-to-reverse:** none of this feature's actions are hard deletes — `rejected` and
  `merged_into_existing` both keep the row queryable under a filter, by design (useful for
  prompt/Playbook tuning later), and both are now reversible via `ReopenItem` (**added at
  review** — API Contracts). The one genuinely hard-to-reverse boundary is `ReopenItem`'s own
  guard: once `resulting_issue_id` is set (F3 created the Linear Issue) or an `OutboundMessage`
  has gone out (F7), reopening is refused — correction past that point means acting in Linear/
  Gmail directly, not in this feature. Auto Mode's skip of human review is explicitly **not**
  retroactively undoable by design (US-2.5) — mitigated by keeping auto-approved items fully
  visible in queue history, never hidden, so a wrong auto-approval is at least discoverable (and,
  if caught before F3 acts, reopenable like any other approval).
- **Compatibility:** greenfield feature on top of a greenfield Meeting Capture feature — no
  existing contract to break. Two external surfaces worth protecting: the `LlmAdapter` interface
  (provider-agnostic per C6, concrete contract now in API Contracts) — avoid leaking a specific
  provider's response shape past the adapter, since F7 reuses this same contract shape; and the
  new `CalendarAdapter.getAttendees()` method added by this spec — Outlook's later adapter
  (roadmap item, App Spec §0 C2) must implement the same `{name, email}` shape.
- **Sensitive data:** `summary_text`/`llm_original_summary_text` and Evidence (via
  `evidence_segment_ids` → `Segment.text`) carry the same verbatim-meeting-content sensitivity the
  Meeting Capture spec already flagged — this feature doesn't copy that text anywhere new (no
  separate audit log here), but a future implementation must not, e.g., log full LLM
  request/response payloads to a generic application log as a debugging convenience; that would
  quietly duplicate sensitive content outside the already-reviewed retention/deletion path.
- **Sending verbatim transcript content to a third-party LLM provider is itself a new data flow,
  not just an internal-logging concern (added at review).** `Segment.text` leaves Cadenza's own
  Postgres store and crosses to whichever C6 provider the Workspace configured (Anthropic/OpenAI/
  local) on every extraction call. Two consequences worth stating plainly, not silently assumed
  away: (1) the Workspace's choice of LLM provider is itself a GDPR data-processor decision — a
  self-hoster who configures a non-local provider is extending their own data-processing agreement
  to that vendor, which is a configuration-time responsibility, not something this feature can
  enforce; (2) the Meeting Capture spec's retention/deletion sweep (and manual discard) only
  reaches Cadenza's own store — if a provider's API retains request content past the call (vendor-
  specific, not controlled here), a "deleted" Transcript may still have left a trace outside
  Cadenza's reach. Neither is a defect in this spec to fix; both should be stated in the Workspace
  Settings UI copy where a provider is configured (§3.5, out of this spec's build, but the copy
  should exist somewhere before go-live).
- **This session's research gap:** Q-NB14 #1 (Linear Triage) and #3 (Vexa speaker correlation)
  were flagged in the brief as worth a live documentation check before locking scope. This
  session's network/web-fetch tooling was denied by the runtime's permission mode, so neither
  claim above was freshly grounded against vendor docs — #3 is addressed by this spec's own design
  (Cadenza does its own Calendar-based matching, independent of what Vexa does or doesn't provide),
  but #1 (Linear Triage) remains a reasoned judgment, not a verified one. Flagged as **Q-NB16**
  below — confirm before Phase 1 implementation starts; the recommended design does not change
  even if Triage turns out to support more than assumed, since it could only ever absorb part of
  the Action-Item-to-Issue slice (F3's job), never this queue's Decision/Risk/Client-Question
  surface.
- **Vendor dependency:** the LLM provider (C6) is the one true external dependency with real cost
  and latency variance — provider-agnostic by design, but prompt-tuning effort is provider-
  specific and will need re-validation on a provider switch; not a blocker for MVP, a known
  maintenance cost.

## 📝 Open items carried forward (non-blocking)

| Question | Status |
|---|---|
| **Q-NB16** (new) — Can Linear's Triage inbox absorb any part of this feature's review surface, beyond what F3 already assumed for Action-Item-to-Issue creation? | Open, non-blocking — this spec's design holds regardless of the answer (see Risks); confirm via direct Linear docs check before Phase 1 build starts |
| Q-NB8 (App Spec) — merge vs. Unowned Queue | **Resolved at this spec's gate (Q2: a)** — merge is blocked the same as approve until ownership/speaker is resolved |

## 📋 Phasing

- **Phase 1 — Extraction, review, and resolution** (US-2.1–2.4): the full manual-review loop —
  trigger, LLM extraction, speaker resolution, the Approval Queue with all four verdicts and the
  Unowned Queue, extraction-failure handling. Independently valuable and complete on its own: an
  owner can turn every captured meeting into reviewed, evidence-linked items without Auto Mode
  existing at all.
- **Phase 2 — Auto Mode** (US-2.5): a Project-level opt-in fast-follow that skips manual review for
  internal, non-client-facing Action Items only. Genuinely separable — Phase 1 is fully useful
  without it, and it adds nothing Phase 1 doesn't already model (the `approval_mode`/
  `is_client_facing` fields and their legality invariant are already part of Phase 1's schema).

## 📋 Implementation Plan

### Phase 1: Extraction, review, and resolution

1. **Extraction trigger.** React to `Transcript.status = ready` (`MeetingCaptured`); create an
   `ExtractionRun(status = running)`. Test: a Transcript reaching `ready` always produces exactly
   one new `ExtractionRun` for its Meeting, never zero, never two.
2. **LLM extraction call + Evidence enforcement.** `LlmAdapter.extract(segments)` returns an
   `ExtractionResult` per the API Contracts schema; any candidate with zero
   `evidence_segment_ids`, or one citing an id outside the request's Segments, is discarded before
   any row is written (X4). A response that fails to parse against the schema at all (edge case
   12) is treated as a run failure, feeding the same one-retry-then-`failed` path as an API error
   — not silently treated as zero items. Test: a transcript with no extractable content yields zero
   persisted `ExtractedItem` rows and a `completed` run — not a `failed` one; a simulated LLM
   response citing a real but wrong Segment still persists (Evidence presence is checked, not
   Evidence correctness — that's a human review job, edge case 2); a simulated malformed/unparseable
   response is distinguishable in test assertions from both of the above — it produces a `failed`
   run, never a silent zero-item `completed` one.
3. **Speaker resolution.** For each item's source Segment(s), call
   `CalendarAdapter.getAttendees(meeting.calendar_event_id)` and match `speaker_label` against the
   result (name match); on a match with an email, create/reuse a
   `SpeakerMapping(signature_confidence = email_matched)`; on no match — including when the
   Calendar call itself errors (edge case 11) — create a Provisional
   Contact and a `name_only` mapping. Set `owner_resolution_status`/the item's client-contact
   linkage accordingly. Test: a known attendee's speech resolves to their Member/ClientContact
   without creating a duplicate Provisional Contact; an unmatched speaker creates exactly one new
   Provisional Contact on first occurrence, and `name_only` mappings are never silently reused on
   a second occurrence without re-confirmation.
4. **Persist `ExtractedItem` (+ kind extensions).** Including the LLM's own `is_client_facing`
   proposal for Action Items, defaulting `true` when ambiguous. Test: an item the LLM marks
   ambiguous persists with `is_client_facing = true`, never `false`, without a human having acted.
5. **`ExtractionRunCompleted` + in-app notification.** Fires once persistence (steps 2–4) completes
   for the run. Test: the event fires exactly once per completed run, after all its items are
   persisted, never before.
6. **Approval Queue UI — list, Evidence inline, four verdicts.** `/queue` lists `pending_approval`
   items, age-sorted with a backlog indicator, Evidence never behind a click, quality-flag banner
   propagated from the source Transcript. Approve / edit-and-approve / reject all one action away.
   Test: an item's Evidence is visible without an extra click; edit-and-approve preserves
   `llm_original_summary_text` unchanged; reject keeps the item queryable under a "rejected"
   filter, never deleted.
7. **Unowned Queue partition + resolve action.** Items with unresolved owner/speaker show in a
   distinct partition with an explanatory blocked message; `ResolveUnowned` assigns a Member or
   confirms/merges a Provisional Contact. Test: an unresolved item cannot be approved (blocked with
   an inline message, not a silent rejection); resolving it moves it into the normal
   approve/reject path.
8. **Merge action.** `ReviewItem(..., merge_into)` restricted to same-`extraction_run_id` targets
   in `pending_approval`; blocked on an unresolved owner/speaker per Q2. Test: merging across runs
   is rejected with a clear message; merging an unresolved item is rejected the same way an
   approve attempt would be; a successful merge leaves the merged item visible under an audit
   filter, not deleted.
9. **Extraction-failure handling.** One automatic retry on LLM/API failure or an unparseable
   response (edge case 12); on continued failure, `ExtractionRun.status = failed` with a visibly
   distinct Meeting-page banner and a manual-retry action. Test: a simulated persistent failure
   leaves the Meeting retriable and never silently looking like a normal zero-item completed run;
   a manual retry that succeeds starts a fresh, normal run.
10. **`ReopenItem`** (added at review). Reverts `approved`/`edited_approved`/`merged_into_existing`
    to `pending_approval`; refused once `resulting_issue_id` is set or the item was already
    batched into an `OutboundMessage`. Test: reopening a plain approved item (no downstream effect
    yet) succeeds and the item re-enters the normal review path; reopening one with
    `resulting_issue_id` already set is rejected with a message pointing to Linear; reopening a
    merged item clears `merged_into_item_id` without affecting its former target.

### Phase 2: Auto Mode

11. **Auto Mode toggle + legality-gated auto-approval.** Project-settings toggle; on item
    persistence (or at review time, whichever is architecturally cheaper), auto-approve items
    where `kind = action_item` **and** `is_client_facing = false` **and** the owner is resolved, on
    an Auto-Mode Project — setting `approval_mode = auto`, `approved_by = null`. Test: a matching
    item on an Auto-Mode Project is approved without a human action and still appears in the
    queue's approved history; an unowned, client-facing, or low-confidence-flagged item is never
    auto-approved regardless of the toggle; disabling Auto Mode mid-stream leaves already
    auto-approved items untouched and only affects items extracted afterward.
