# Extraction & Approval Queue

- Date: 2026-12-06
- Category: feature
- Priority signal: extreme — Phase 1 of §7, P0, no practical workaround; this is Cadenza's core
  differentiating IP (turning a transcript into reviewable decisions/tasks/questions/risks).
- Risk signal: medium — no vendor `docs-only` risk (the LLM capability is contract-only, §0 C6),
  but real engineering risk around the anti-hallucination guardrail (X4: every item must cite
  real Evidence) and around Q-NB8 (can an unresolved item be merged away without being
  identified?) and Q-NB14 #1/#3 (Linear's native Triage inbox or Vexa's own speaker correlation
  might shrink part of this feature's scope — worth a cheap spike before committing to a full
  bespoke Approval Queue UI).
- Routing: om-spec-writing "Extraction & Approval Queue for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-extraction-approval-queue.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C6 LLM), §1.3, §1.4 (`ExtractionRun`,
  `ExtractedItem`, `SpeakerMapping`, `ProvisionalContact`), §3 WF2, §3.5 (Approval Queue, Unowned
  Queue), §4 WF2, §5 US-2.1–2.5, §7 Phase 1

## Problem

Today, turning a meeting transcript into anything actionable means someone re-reading or
re-watching it and manually writing down decisions, tasks, client questions, and risks — slow,
and the resulting items are written for a human, not for a coding agent. This feature extracts
candidate items from a captured Transcript with evidence citations, resolves speakers to known
people, and puts everything through a human-in-the-loop Approval Queue before anything proceeds —
nothing reaches a client or a tracker without a deliberate approval. ROI: replaces 30–60 minutes
of re-watching/note-writing with a 5–10 minute evidence-linked review pass (drives K1, K5
approval-acceptance rate, K6 unowned rate).

## Agreed direction

In scope:
- **US-2.1** Review an extracted item with its source quote (rung 5, new — Cadenza's own
  differentiator, no block offers an evidence-linked human-review inbox). Happy: approve as-is.
  Alternate: edit-and-approve, preserving `llm_original_summary_text` for audit. Failure: reject
  — stays visible under a filter, never silently deleted.
- **US-2.2** Resolve an Unowned Queue item (owner/speaker couldn't be matched) by assigning a
  Member or confirming/merging a Provisional Contact (rung 5, new). Failure: approving while
  still unresolved is blocked with an explicit message.
- **US-2.3** Merge a duplicate item within the same extraction run (rung 5, new, narrow by
  design). Failure: merging across meetings is rejected by the same-`extraction_run_id` invariant.
- **US-2.4** Be notified when extraction itself fails, distinctly from a meeting that legitimately
  produced nothing (rung 4, orchestration — retry + a visibly distinct Meeting state). Failure:
  manual retry also fails → stays visibly `failed`, retriable, never silently reverting.
- **US-2.5** Auto Mode — skip manual approval for purely internal, non-client-facing Action Items
  on a Project that opts in (rung 5, new — a Project toggle plus the already-modeled
  `approval_mode = auto` legality check). Failure: unowned, client-facing, or low-confidence items
  are never auto-approved regardless of the toggle; no `OutboundMessage` is ever auto-approved
  under any circumstance (X4) — Auto Mode never touches that boundary.

Rejected / to re-examine before building the full bespoke UI: the underlying LLM extraction call
itself is `n/a`-grounded (contract-only, §0 C6) and is genuine new engineering — not rejected,
just note it is prompt/parsing work, not a vendor integration. Architect checkpoint #2 flagged two
unconfirmed candidates worth a cheap spike before locking this feature's scope: whether Linear's
native **Triage** inbox could absorb the Action-Item slice of this queue (it can't cover
Decisions/Risks/Client Questions or inline Evidence, so at most it shrinks, never replaces, part
of this feature — Q-NB14 #1), and whether Vexa/Attendee already correlates diarized speakers to
calendar participant e-mails, which would shrink Speaker Mapping's "new" scoring (Q-NB14 #3).

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity | `owner` (internal) reviews/resolves/merges; no external persona touches this feature directly |
| Entity fields | `ExtractionRun`, `ExtractedItem` (+ its 4 `kind` extensions), `SpeakerMapping`, `ProvisionalContact` — §1.4 |
| Anti-hallucination invariant (X4) | An `ExtractedItem` with zero `evidence_segment_ids` is never created — enforced before the item exists, not as a UI-layer filter |
| Speaker resolution mechanism (Q4) | Display name + calendar e-mail, confirmed once in UI, remembered — never biometric |
| Auto Mode legality (added at the Phase 4 challenger gate) | `approval_mode = auto` only legal when `kind = action_item` **and** `is_client_facing = false`; this is the exact boundary US-2.5 must enforce, never weaken |
| Cross-run merge guard | `merged_into_existing` always shares `extraction_run_id` with its target — a schema-level guard, not prose (Phase 1 challenger fix) |
| **Open, not blocking (Q-NB8)** | Can US-2.3's merge be performed on an item still in the Unowned Queue? Recommend blocking merge the same as approve until confirmed otherwise — decide explicitly in this feature's design, don't default silently |
| **`docs-only` spike candidates (Q-NB14 #1, #3)** | Linear Triage / Vexa speaker correlation — worth checking before committing to full new-build scope on the Approval Queue UI and Speaker Mapping; neither is confirmed, treat both as "probably still mostly new code" until proven otherwise |

## Non-goals

- Drafting the Linear Issue itself from an approved Action Item — that's Agent-Ready Issue
  Creation (F3)
- Batching/sending Client Questions or Meeting Summaries — that's Client Communications Loop (F7)
- Project memory / cross-meeting Commitment tracking — v2, WF7, blocked on Q-NB6

## Affected areas

- §4.5 module: Extraction & Approval (behind `LlmAdapter`) — the core differentiator module
- §3.5 pages: Approval Queue, Unowned Queue partition
- Upstream dependency: LLM provider (Anthropic/OpenAI/local, provider-agnostic per §0 C6) — not
  vendor-risk in the `docs-only` sense, but a real prompt-engineering cost center
