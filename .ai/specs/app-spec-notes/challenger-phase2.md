# Challenger gate — Phase 2 (§5 User Stories + Cross-Story Impact Matrix)

Execution: fresh subagent (general-purpose), scope limited to §1.3/§1.4 (context only), §5, Cross-Story Impact Matrix.

## CRITICAL (fixed inline in the spec)

1. **US-6.2's "reversible" correction silently orphans downstream event effects.** Toggling a mistakenly-marked `ClientQuestion` back to `unanswered` fixes the field but leaves `ClientQuestionAnswered`'s side effects (K4 computation input, v2 Commitment fulfilment) stale — no `ClientQuestionReopened` event, no un-fulfillment path.
   - Fix: add `ClientQuestionReopened` event; K4 computed live from current `answer_status` (not an append-only counter) so correction is automatically reflected; v2 Commitment fulfilment note added as forward-compat callout.

2. **LLM extraction failure (`ExtractionRun.status = failed`) has no owning story — WF2 is assumed-success only.** No notification, no retry story, no terminal Meeting state.
   - Fix: add **US-2.0** covering extraction failure — owner notified, manual-retry action, Meeting stays in a visible non-silent state.

3. **Two of three `OutboundMessage` kinds (`meeting_summary`, `progress_report`) have zero user stories.** US-6.1 only covers the `client_questions_batch` kind. WF6 edge case 4 (two summaries same day) has no owning story.
   - Fix: add **US-6.0** (review/approve/send a Meeting Summary, including the same-day-duplicate edge case) and **US-6.3** (manually trigger and send a Progress Report).

## WARNING (logged as non-blocking Open Questions, not fixed inline — see §10 Q-NB8–Q-NB11)

4. Merge (US-2.3) vs. Unowned Queue resolution ordering — can an unresolved item be merged away without ever being identified?
5. Meeting→Project reassignment after extraction has started — unaddressed, denormalization risk on `ExtractedItem.project_id`.
6. US-6.1 direct-send API-call failure (auth/quota/outage), distinct from post-send bounce.
7. Matrix gaps: (a) US-3.2↔US-4.1 stale-precondition interaction lives only in US-4.1 prose, not as a matrix row — **fixed inline**, added as a matrix row since it was already resolved in prose, just not recorded; (b) US-1.1 calendar disconnect against an already-scheduled bot join — logged as Q-NB.
8. Capacity check-then-act race between two *different* Issues becoming Ready near-simultaneously (TOCTOU on `open_delegated_issue_count`) — logged as Q-NB (MVP single-agent-slot scale makes this low-probability; v2 concern).
9. US-0.1/US-0.2 are happy-path-only — **fixed inline**, minimal failure paths added.
10. US-1.3 mid-meeting consent revocation after initial implied/explicit consent — logged as Q-NB (legal nuance, not purely a modeling gap).

Verdict received: 3 CRITICAL, 7 WARNING. All CRITICAL fixed inline below plus WARNING #7a and #9 (cheap, no scope growth) fixed inline; the rest logged as Q-NB8–Q-NB11 in §10.
