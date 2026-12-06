# Architect checkpoint #2 — Phase 3 (story-to-platform mapping)

Execution: fresh subagent (general-purpose), given only the App Spec file so far (through §6) and
asked two bounded questions: (A) did we miss a platform capability a high-scored gap could use
instead; (B) did we overengineer anything a configuration/extension point already covers.

## A — Missed platform capability? (3 findings, all "worth checking", none confirmed)

- **A1.** Linear's native **Triage** inbox could absorb the Action-Item slice of the Approval
  Queue UI (§4 WF2 row, §6 US-2.1–2.3) as a rung-1/2 mechanism instead of bespoke Cadenza UI —
  but only for Action Items (the only kind that becomes an Issue); Decisions/Risks/Client
  Questions and the inline-Evidence requirement still need Cadenza's own queue. Shrinks, does not
  zero out, the single largest new-code line item in the spec.
- **A2.** The Needs-Your-Call Queue's "what's blocked and why" half (§4 WF4 row, §6 US-4.2) might
  be a Linear label/filtered-view instead of a dedicated Cadenza page. Weaker than A1 — Linear's
  custom per-issue state support is thin.
- **A3.** Vexa/Attendee may already correlate diarized speakers to calendar participant e-mails,
  shrinking (not eliminating) Speaker Mapping's "new" scoring (§4 WF2 "Speaker resolution" row).
  Low confidence — known hard problem across meeting-bot vendors.

No finding for seed/demo data or US-2.4 (both inherently Cadenza-internal).

## B — Overengineered? (2 findings: 1 substantive-unconfirmed, 1 nit)

- **B1.** WF4's persisted concurrency count-check (§4 WF4 row, §6 US-4.1) may be solving a problem
  Cyrus's own Linear-Agent-SDK polling/session loop already self-throttles — if so, MVP only
  needs to gate `daily_review_capacity`, not a separate agent-slot count. Hinges on undocumented
  Cyrus behavior.
- **B2. (nit)** The Review Gate guard invariant (§4 WF5, 1 commit) is justified by guarding
  "UI, API, import, admin tooling" paths the spec's own §2/§3.5 never scope into MVP (single-user
  web UI only). Cheap, internally-inconsistent framing rather than a real cost problem.

No finding for idempotent delegation (US-4.1/US-4.2) or WF6's approval/channel logic — both
already minimal / already corrected in the right direction.

## Verdict

3 findings under A (worth-checking, none confirmed), 2 under B (1 worth-checking, 1 nit). **Nothing
blocking** — every finding is a pre-Phase-4 spike candidate, same category as the existing
Q-NB13 grounding risks, not a contradiction of decided scope. Folded into **Q-NB14** rather than
reopening §4/§6's scoring now, per the subagent's own recommendation.
