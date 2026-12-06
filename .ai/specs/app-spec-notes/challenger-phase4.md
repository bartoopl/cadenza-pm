# Challenger gate — Phase 4 (§7 Phasing & Rollout)

Execution: fresh subagent (general-purpose), scope §7 using §0/§1.3/§1.4/§3/§4/§5/§6 as supporting
context only (not re-reviewed for their own sake).

## CRITICAL (fixed inline in the spec)

1. **GDPR scheduled retention/deletion sweep has zero commits anywhere in the 64-commit MVP
   total**, despite being a stated non-negotiable (TL;DR, X1) and a fully-specified domain
   invariant since Phase 0 (`Workspace.retention_days_transcripts`, the "documented exception" to
   the Evidence invariant). §4's WF1 row only ever costed the *refusal-triggered* immediate
   discard cascade, never the *time-based* scheduled sweep.
   - Fix: added `TranscriptRetentionExpired` event (§1.4); new WF1 gap-matrix line "Scheduled
     retention/deletion sweep" (+2 commits, WF1 14→16); new story **US-1.5**; added to §7 Phase 1.

2. **Auto Mode (auto-approval of internal, non-client-facing Action Items) has no commits, no
   story, and no gap-matrix line**, despite being a TL;DR non-negotiable, a modeled invariant
   (`approval_mode = auto` legality), a named §3.5 UI toggle, and assumed-to-exist in WF2's own
   journey text and edge case 4.
   - Fix: new WF2 gap-matrix line "Evaluate/apply Auto Mode" (+2 commits, WF2 16→18); new story
     **US-2.5**; added to §7 Phase 1.

MVP total: 64 → **68 atomic commits** (Phase 1 45→49).

## WARNING (fixed inline — cheap, no scope growth)

3. Phase 1's AC list omitted two already-documented invariants that directly protect Phase-1
   stories: the cross-run merge guard (US-2.3) and `ClientContact.provisional=false` ⇒ has email
   (US-2.2). Added to Phase 1 Domain criteria.
4. Phase 2's PM cut of the Q-NB11 atomic-increment guard said "self-correcting" without citing
   Q-NB14's Cyrus-self-throttling finding or clarifying what "self-correcting" means (future
   passes stop making it worse, not that an over-delegation reverses itself). Reworded, added the
   Q-NB14 cross-reference.
5. Phase 1's Business criteria only listed happy-path bullets, skipping the resilience stories
   also shipping in that phase (US-1.4, US-2.2, US-2.4, US-3.2). Added four bullets.
6. Phase 2-before-Phase 3 ordering rested only on raw commit cost under a tied P1 priority,
   without addressing that WF6 (client loop) more directly serves the paying segment's trust
   argument than WF4 (internal convenience). Strengthened "Why this order" with the trade-off
   made explicit, logged as **Q-NB15** (non-blocking — confirms a PM judgment call, not a defect)
   so the requester can swap Phase 2/3 order if they weigh client-facing value higher.

Verdict received: 2 CRITICAL, 4 WARNING, gate could not close as-is. All fixed inline; re-running
the Phase 4 gate was not required per the skill (same bar as other gates: substantial fixes get
a re-run only if the fix itself introduces new risk — these are additive, not restructuring).
