# Backward compatibility

This document inventories Cadenza's protected contract surfaces as they exist
today, and the required path for changing each one. It grows as the
implementation grows — a new surface (an HTTP route, a migration, an
integration payload) gets a row here in the same PR that introduces it.
Review skills check changes against this file.

## HTTP routes

| Route | Shape | Breaking change is... | Required path |
|---|---|---|---|
| `GET /health` | `200 { "status": "ok" }`; any other path returns `404` | Removing the route, changing the 200 shape, or changing the success status code | Add the new shape alongside the old one for a deprecation window, or bump a version prefix; note the change in the PR body |
| `POST /calendar/connect` | Body `{ oauthCode }` → `200 { status: "connected" \| "needs_reconnect" }` | Changing the response shape or the meaning of `status` | Same as above |
| `POST /meetings/:id/assign` | Body `{ projectId }` → `200 Meeting`; `404` unknown meeting; `422` Project has no Playbook | Changing status codes or the `Meeting` shape | Same as above |
| `POST /meetings/:id/ignore` | `200 Meeting`; `404` unknown meeting | Changing status codes or the `Meeting` shape | Same as above |
| `POST /meetings/:id/discard` | Body `{ reportedBy, note? }` → `200 Meeting`; `404` unknown meeting; `409` when `bot_status` isn't `joining`/`in_lobby`/`recording` | Changing status codes or the `Meeting` shape | Same as above |
| `POST /meetings/:id/transcript` | Body `{ contentBase64, projectId? }` → `200 { transcript: Transcript, outcome: "created" \| "replaced" }`; `400` empty/binary file or malformed input; `404` unknown meeting; `422` Meeting unassigned with no/invalid `projectId`, or the given Project has no Playbook | Changing status codes or the response shape | Same as above |

These four implement the Meeting Capture & Consent feature's API Contracts
(`.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md`). The transcript
upload route implements Manual Transcript Upload's API Contracts
(`.ai/specs/2026-12-06-cadenza-manual-transcript-upload.md`). As further
feature specs under `.ai/specs/` land, each new route or response-shape
change gets its own row here.

## Database schema

The Meeting Capture & Consent feature's migration
(`migrations/1796595314322_meeting-capture-consent.sql`) is the first to
ship, defining `meeting`, `recording_consent`, `transcript`, `segment`,
`audit_log_entry`, and a `calendar_connection` singleton table (a scope
addition beyond that spec's own Data Model — see the migration's comment).
This section's policy applies from here on:

- A migration that has already shipped (merged to `main`) is never edited in
  place; a schema change ships as a new migration.
- Every migration needs a working `down` migration, verified up-and-down in
  CI or locally before merge (see `CODE_REVIEW.md`).
- Dropping or renaming a column/table that application code still reads is a
  breaking change: the required path is (1) stop reading/writing the old
  shape, (2) ship and verify that, (3) only then migrate the schema.
- `audit_log_entry` must never gain a column that could carry `Segment.text`
  or `RecordingConsent.objection_note` — see the migration's comment and the
  feature spec's Risks section. Any schema change widening this table is a
  breaking change to a GDPR-sensitive guarantee, not just a column add.

`migrations/1796629608673_retention-sweep.sql` (Transcript & Recording
Retention Sweep, F1c) widens `audit_log_entry.event` and `.reason_code`'s
`CHECK` constraints to add `retention_expired` /
`retention_window_expired` alongside the existing values — no column added,
so the GDPR invariant above still holds.

`migrations/1796639653596_workspace-member-project-foundation.sql` is
unspecced foundational scaffolding, not a feature-spec implementation: it
adds `workspace`, `member`, and `project` (the App Spec's
`.ai/specs/2026-12-06-app-spec-cadenza.md` §1.4 Domain Model defines all
three; no shipped or specced feature created them until now, and every
remaining spec assumes they exist), trimmed to the minimal subset other
specs need — see the migration's own comment for exactly which App Spec
fields were dropped and why. No row is seeded; Seed & Demo Data
(`.ai/specs/2026-12-06-cadenza-seed-demo-data.md`) owns creating the first
`workspace` row.

`meeting.project_id` deliberately stays a bare `uuid` with no foreign key
even though `project` now exists. An earlier version of this migration did
add `FOREIGN KEY (project_id) REFERENCES project (id)`, reasoned as safe
because the column is nullable and there is no production deployment yet
to orphan. That reasoning missed the real failure mode: it's not about
orphaning *existing* rows, it's that nothing in this codebase creates a
real `project` row at all yet — `MeetingService.assignMeeting`
(`src/meetings/meeting.service.ts`) writes `meeting.project_id` after
checking only the `src/meetings/playbook-lookup.ts` stand-in, never a real
table lookup. Verified live against real Postgres: adding the FK broke
every already-shipped `AssignMeeting` call (F1a) with a foreign-key
violation, surfaced as an unhelpful generic `500` — invisible to the
existing test suite because the hermetic pg-mem harness
(`src/meetings/test-support/pg-mem-pool.ts`) doesn't enforce it. Add this
constraint in a later migration once Project/Playbook Setup (or whatever
ships Project CRUD first) actually creates rows — and backfill
`AssignMeeting`'s playbook-lookup stand-in into a real Project check at the
same time.

`migrations/1796657163640_extraction-approval-queue.sql` (Extraction &
Approval Queue, F2 Phase 1a —
`.ai/specs/2026-12-06-cadenza-extraction-approval-queue.md`) adds `client`,
`client_contact`, `speaker_mapping`, `extraction_run`, `extracted_item`,
`extracted_item_evidence`, `action_item`, `client_question`, `risk`, and
`decision_spawned_action_item`. This phase only builds the extraction
pipeline (`src/extraction/extraction.service.ts`) — the Approval Queue API/
UI (ReviewItem, ResolveUnowned, merge, ReopenItem, RetryExtraction,
SetAutoMode) and Phase 2 Auto Mode are not built yet, so every row this
phase writes has `status = 'pending_approval'`, `approval_mode = 'manual'`,
and `approved_by`/`approved_at`/`merged_into_item_id` all `NULL`; the
columns/`CHECK` constraints still model the feature's full target shape so
a later phase doesn't need a schema change. Three scope-bridging decisions,
same spirit as the gaps already documented above:

- `extracted_item.project_id` has no foreign key, for the identical reason
  `meeting.project_id` has none above — it is denormalized straight from
  `Meeting.project_id`, which itself may not reference a real `project` row.
- `speaker_mapping.confirmed_by`/`confirmed_at` are nullable even though the
  spec's Data Model marks both required: Phase 1a only ever creates
  `SpeakerMapping` rows automatically during extraction — there is no human
  in the loop yet to populate them (that's the Approval Queue UI, not built
  by this migration).
- Every auto-created Provisional `client_contact` is filed under one
  lazily-created `client` row per Workspace named `'Unknown'`, because
  nothing in this codebase links a Project to a real Client yet (`project`
  dropped `client_id` as unspecced, same gap as the migration above).

`extracted_item_evidence.segment_id` uses `ON DELETE CASCADE`, not a bare
column or `RESTRICT`. This is a real cross-feature interaction the
retention-sweep spec already anticipated and sanctioned (App Spec's X4
exception: "a Segment a surviving `ExtractedItem` once cited can be
hard-deleted past the retention window... the only sanctioned case where
that Evidence reference is allowed to go stale" — see
`.ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md` Edge Case 6 and
the matching comment already in `src/meetings/retention-sweep.service.ts`,
written before this table existed to receive it). `RESTRICT` would have
made the already-shipped `RetentionSweepService` start failing with a FK
violation the first time it ever swept a Segment some `ExtractedItem` cited
— verified against real Postgres (migrate up/down/up, plus a live smoke
test exercising every `CHECK` constraint and the cascade itself) and
covered by a new test in `retention-sweep.service.test.ts`.

## Configuration contract (environment variables)

| Variable | Defined in | Breaking change is... | Required path |
|---|---|---|---|
| `PORT` | `src/config.ts`, `.env.example` | Changing the default or its meaning | Note in the PR body; this is a deploy-time concern, not a data concern |
| `DATABASE_URL` | `src/config.ts`, `.env.example` | Changing the expected connection-string shape | Document the new shape in `.env.example` and the PR body |
| `VEXA_API_URL`, `VEXA_API_KEY` | `.env.example` | Renaming or repurposing these without updating every reader | Grep for the variable name before renaming; update `.env.example` and `README.md` in the same PR |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | `.env.example` | Same as above | Same as above |
| `LINEAR_API_KEY` | `.env.example` | Same as above | Same as above |
| `LLM_PROVIDER`, `ANTHROPIC_API_KEY` | `src/config.ts`, `.env.example` | Same as above | Same as above |
| `RETENTION_DAYS_TRANSCRIPTS` | `src/config.ts`, `.env.example` | Changing what "unset" means (it must stay fail-safe/no-op, never default to a number) or changing the unit | Scope reduction, not the spec's final shape: this is a global stand-in for the App Spec's per-Workspace `retention_days_transcripts` until a Workspace table exists (see `.ai/specs/2026-12-06-cadenza-transcript-retention-sweep.md`); replacing it with a per-Workspace lookup is the expected follow-up, not a breaking change to flag here |

A deployed instance's `.env` is operator-owned and not in version control;
renaming or removing a variable without a deprecation note strands existing
deployments silently. Always update `.env.example` and `README.md` together
with the code that reads a variable.

## Docker / deployment surface

| Surface | Defined in | Breaking change is... | Required path |
|---|---|---|---|
| Exposed port `3000` | `Dockerfile`, `docker-compose.yml` | Changing the container's listening port without updating both files | Update `Dockerfile` `EXPOSE`, `docker-compose.yml` `ports`, and `README.md` together |
| `db` service (Postgres 16, user/db `cadenza`) | `docker-compose.yml` | Changing the default credentials or major Postgres version | Note in the PR body; update `.env.example`'s `DATABASE_URL` default to match |

## Package / CLI surface

Cadenza ships as an application (`package.json` `"private": true`), not a
published library — there is no external package API or CLI to protect yet.
If one is added later (a published npm package, a CLI binary), it gets its
own section here before the first release that ships it.

## Published events / webhooks

None yet. Cadenza's App Spec (`.ai/specs/2026-12-06-app-spec-cadenza.md`)
defines domain events (e.g. `OutboundMessageSent`, `IssueAbandoned`); once an
implementation emits any of them to an external consumer (a webhook, a queue
topic), that payload shape becomes a protected surface and gets a row here.
