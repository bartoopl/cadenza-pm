# Seed & Demo Data

- Date: 2026-12-06
- Category: feature
- Priority signal: medium — ships last within Phase 1 since its own success criteria need F1–F4's
  entities to be meaningful, but it is cheap (2 commits) and could move earlier for a thinner demo
  if sequencing pressure demands it.
- Risk signal: low — entirely Cadenza-internal, no vendor dependency at all.
- Routing: om-spec-writing "Seed & Demo Data for Cadenza — brief: .ai/specs/briefs/2026-12-06-cadenza-seed-demo-data.md"
- App Spec: `.ai/specs/2026-12-06-app-spec-cadenza.md` — §2, §5 US-0.1/0.2, §7 Phase 1

## Problem

Someone evaluating Cadenza — or the owner themself, testing after setup — needs to see the whole
pipeline working without first running a real meeting through it. This feature seeds one `owner`
user and realistic demo data spanning every lifecycle state across the Phase 1 entities, so the
product is testable out of the box.

## Agreed direction

In scope:
- **US-0.1** Seed command creates one `owner` user with a known, console-logged password;
  idempotent (re-running creates no duplicates); e-mail follows a documented pattern. Failure
  (added at the Phase 4 challenger gate): an interrupted seed run must not leave a partial
  Workspace (wrap in one transaction); running against a non-empty database refuses with a clear
  error rather than creating a second demo Workspace silently alongside real data.
- **US-0.2** Realistic demo data: 2–3 Meetings across lifecycle states (captured-and-triaged,
  awaiting assignment, `not_captured` with a reason), Extracted Items across statuses including
  one in the Unowned Queue and one `low_confidence`, Issues across `delegation_blocked_reason`
  states including one delegated and one with a merged PR, demo `OutboundMessage`s in each
  channel, one answered `ClientQuestion`. All demo entity names contain a "Demo" marker. Failure
  (added at the Phase 4 challenger gate): re-running the seed script against a Workspace that
  already has real owner-created data must detect non-seed-marked rows and refuse, never
  delete/overwrite content it doesn't own.

Rejected: seeding multiple roles/personas — MVP has exactly one role (`owner`, §2), so there is
nothing else to seed; multi-persona seeding is a v2 concern if/when the identity model grows.

## Resolved unknowns

| Question | Answer (from the App Spec) |
|----------|----------------------------|
| Identity / roles to seed | Exactly one: `owner` (§2) — MVP is single-user by design (Q5) |
| What demo data must cover | Every Phase 1 entity across multiple lifecycle states — the exact list is in US-0.2 above, drawn directly from §5 |
| Demo data marker convention | All demo entity names contain the literal string "Demo" |

## Non-goals

- Seeding data for Phase 2 (WF4 capacity states) or Phase 3 (WF6 client-comms kinds) in this
  feature — add that incrementally once Capacity-Aware Auto-Delegation (F6) and Client
  Communications Loop (F7) exist, rather than seeding entities this feature's own scope hasn't
  built yet
- A UI for managing/resetting demo data beyond the seed command itself

## Affected areas

- No dedicated module — a seed script against the data model F1–F4 establish
- Depends on F1, F2, F3, F4 existing first (their entities are what gets seeded)
