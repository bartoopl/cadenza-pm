# Architect checkpoint #1 — Workflow Gap Analysis (§4)

Execution: subagent (Agent tool, general-purpose, fresh context, no vendor source access — all
reasoning from the spec's own `docs-only` claims + general knowledge of how Linear/GitHub/Gmail/
meeting-bot APIs typically behave), run 2026-12-06, after the Phase 1 workflows challenger gate.

## Verdict

Findings adopted: 2 clear overengineering cases (fixed by right-sizing, not by cutting scope),
2 likely-too-high scores reduced on reasonable confidence, 1 likely-too-low score raised, 1
business-priority correction. Nothing was flagged as a fully missed platform capability (the
closest candidate — WF3's repo file-hints — was reframed as overengineering instead: use the
capability more directly rather than build a bespoke layer on top of it).

## Re-scoring applied

| Item | Before | After | Reasoning | Business decision affected? |
|------|--------|-------|-----------|------------------------------|
| WF4 "Compute CapacityPlan" | 5 (large) | 2 (small, renamed "count check") | MVP's actual auto-delegation gate only needs a concurrency count (`agent_slot_limit`, already two counts) — the full hour-based engine (Q2a) only matters for multi-developer scheduling, which doesn't exist until `developer` (v2) ships. **Not a reversal of Q2's confirmed capacity model** — the hour-based fields stay in the domain model for v2, just not costed into MVP | No — Q2 still stands as the model; only the MVP build order changed |
| WF1 "Manual upload fallback" | 4 (large) | 1 (small) | Accept a pre-transcribed **text** upload for MVP instead of building audio-upload + diarization; reuses the existing `Transcript`/`Segment` schema with a parser. Audio-upload diarization deferred to v2 | Minor — Q12(iii) confirmed "manual upload fallback in MVP," which still holds; only the medium (text, not audio) changed |
| WF1 "Per-participant consent capture" | 3 (medium) | 2 (small–medium) | Q15's confirmed `implied_consent` policy only requires refusal-detection, not full consent-dialogue parsing — a narrower problem than first scoped | No — Q15 unaffected, just a tighter read of what it actually requires to build |
| WF3 "Repo file hints" | 3 (medium) | 2 (small) | Use GitHub's native code-search API directly instead of a bespoke ranking heuristic; the coding agent (Cyrus) explores the repo itself regardless, so this field is a pure optimization hint, not a dependency | No — Q13's opt-in-per-Project decision is unchanged, only the implementation shrinks |
| WF6 "Direct send + delivery status" | 2 (small) | 3 (small–medium) | **Underscored, not overscored:** Gmail has no native send/bounce push webhook; bounce detection needs mailbox-side Delivery Status Notification watching, correlated back to the sent message | No |
| WF4 business priority | P0 | P1 | Its own workaround ("a human manually assigns every Issue") is fully viable, unlike WF1/WF2/WF3/WF5 where the workaround is "today's broken status quo." Its cost no longer justifies equal urgency once right-sized | No — a sequencing call for Phase 4, not a scope cut |

## Totals impact

| Workflow | Before | After |
|----------|--------|-------|
| WF1 | 18 | 14 |
| WF2 | 14 | 14 (unchanged — correctly scored, this is Cadenza's real product) |
| WF3 | 10 | 9 |
| WF4 | 9 | 6 |
| WF5 | 4 | 4 (unchanged — correctly scored, mostly native integration) |
| WF6 | 9 | 10 |
| **MVP total** | **64** | **57** |

## Not adopted / explicitly OK'd by the checkpoint

WF2 (LLM extraction 4, Speaker resolution 3, Approval Queue UI 4), WF3's Issue-creation and DoR
steps, WF4's auto-delegate and Needs-Your-Call UI steps, all of WF5, and WF6's batching/drafting/
draft-creation/manual-marking steps were explicitly confirmed as right-sized — these are either
genuine new engineering (extraction, scheduling UI, capacity logic where it remains) or correctly
thin wrappers over native APIs. No changes made.
