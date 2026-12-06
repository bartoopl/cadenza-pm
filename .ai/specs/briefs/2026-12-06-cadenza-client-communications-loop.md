# Client Communications Loop

- Date: 2026-12-06
- Category: feature
- Priority signal: high — Phase 3 of §7, P1 (viable manual workaround exists — a human drafts/
  sends client e-mail by hand, today's status quo). **Note (Q-NB15, logged non-blocking):** the
  App Spec ships this after Capacity-Aware Auto-Delegation on cost/risk grounds (13 vs. 6
  commits), but it arguably serves the paying segment's client-trust argument more directly —
  confirm the Phase 2/3 order with the requester before assuming this sequencing is final.
- Risk signal: medium-high — the other consolidated `docs-only` grounding risk in Q-NB13 lives
  here: Gmail has no push webhook for send/bounce status, so direct-send delivery confirmation
  needs a mailbox-watching mechanism, not a simple webhook.
- Routing: om-spec-writing "Client Communications Loop for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-client-communications-loop.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §0 (C8 Gmail), §1.4 (`OutboundMessage`),
  §3 WF6, §4 WF6, §5 US-6.1–6.4, §7 Phase 3

## Problem

Even once Issues are flowing, the client still needs a human-drafted summary, a batch of
questions, or a progress update — today written from scratch each time. This feature batches,
drafts, and sends all three kinds of client-facing communication through one approval-gated
mechanism (Gmail draft by default, direct-send opt-in), and tracks whether a question got
answered. ROI: makes K3 (PM hours saved) and K4 (client questions closed ≤ 48 h) measurable for
the first time — Phases 1–2 can report K1/K2 without this feature, but K3/K4 have zero
instrumentation until it ships.

## Agreed direction

This stays **one feature**, not split by `OutboundMessage` kind: US-6.3/US-6.4 both depend on the
approval/channel mechanism US-6.1 builds (one aggregate root, one approval gate, one
Gmail-draft-vs-direct-send mechanism) — splitting them would leave half a feature unable to ship
standalone.

In scope:
- **US-6.1** Batch, review, approve, send Client Questions (rung 5 for batching, new; rung 1–2
  for Gmail draft creation, a thin wrapper; rung 3 for direct-send, C8's own extension point).
  Happy: default `gmail_draft`, owner sends personally. Alternate: `direct_send` opt-in,
  `delivery_status` tracks whether it landed. Failure: a recipient still a Provisional Contact
  with no real e-mail — creation is blocked with a clear message (direct dependency on Extraction
  & Approval Queue's US-2.2, the resolution path).
- **US-6.2** Mark a question answered, and reopen it if marked by mistake (rung 5, new). Happy:
  owner marks it from the Client Comms page. Failure: `ClientQuestionReopened` fires and clears
  `answered_at` so K4 (computed live, never an append-only counter) is correct again immediately
  — this exact gap was a CRITICAL fix at the Phase 2 challenger gate, treat it as load-bearing,
  not optional.
- **US-6.3** Review/send the auto-drafted Meeting Summary (rung 3, reuses the same LLM plumbing
  as Extraction & Approval Queue's extraction call). Alternate: two same-day summaries for the
  same client both surface distinctly — never silently auto-merged. Failure: the source
  `ExtractionRun` failed — no summary draft exists for that meeting; owner falls back to a manual
  one, same as any other missing-summary case.
- **US-6.4** Trigger and send a Progress Report on demand (rung 3 for drafting, rung 5 for the
  aggregation query + trigger UI — this story is what surfaced its own gap: `progress_report`
  existed in the domain model since Phase 0 but had zero platform-mapping coverage until the
  Phase 2 challenger gate). Alternate: nothing new to report — the draft says so explicitly
  rather than fabricating content. Failure: triggered twice before the first is sent — both
  drafts coexist, no dedup rule exists for this kind; owner discards the stale one manually.

Rejected: solving Gmail's bounce-detection gap with a bespoke webhook — Gmail doesn't expose one;
the correct approach (watching the mailbox for a Delivery Status Notification) needs a spike
before this feature's direct-send path is designed, not an assumed webhook integration.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity | `owner` (internal) batches/reviews/sends/marks; the Client Contact is external with **no account**, reached only by e-mail — never a portal login |
| Entity fields | `OutboundMessage` (all three `kind`s) — §1.4 |
| Approval non-negotiable (X4) | No `OutboundMessage` is **ever** auto-approved, regardless of Auto Mode or channel — this boundary is absolute and this feature must never add a bypass |
| Recipient invariant | Every `recipient_contact_ids` entry must have `provisional = false` (a real e-mail) at creation time — rejected otherwise, never silently skipped |
| Channel default (Q14) | `gmail_draft` default, `direct_send` opt-in per message or per Project |
| K4 live-computation (fixed at the Phase 2 challenger gate) | K4 must be computed live from current `answer_status`/`answered_at`, never an append-only counter — `ClientQuestionReopened` is the event that keeps this correct after a correction |
| **`docs-only` spike (Q-NB13 #4)** | Does Gmail expose *any* delivery/bounce signal beyond watching the mailbox for a DSN? Unconfirmed — spike before finalizing the direct-send delivery-status design |
| **Open, not blocking (Q-NB10)** | What happens when the send API call itself fails (expired OAuth, quota, outage), distinct from a post-send bounce? Recommend the existing `delivery_status = failed` value covers it with a distinct message — confirm this isn't conflated with a bounce in the UI design |

## Non-goals

- Client portal login or any account for Client Contacts (§2 decided: e-mail-only, no account)
- Automatic answer-detection from inbound e-mail parsing — answer-marking is explicitly manual by
  design (Q12ii), not a mechanism to build
- Project memory / stale-commitment tracking across meetings — v2, WF7, blocked on Q-NB6

## Affected areas

- §4.5 module: Client Comms (behind `EmailAdapter`)
- §3.5 page: Client Comms
- Upstream dependency: Gmail API (`drafts.create`, `messages.send`) — the bounce-detection gap is
  the one named grounding risk here (Q-NB13 #4)
