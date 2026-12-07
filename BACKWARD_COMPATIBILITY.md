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

It also tightens `meeting.project_id`, previously a bare `uuid` with no
foreign key (`Project` didn't exist when the meeting-capture-consent
migration shipped), into `FOREIGN KEY (project_id) REFERENCES project
(id)`. This is safe to add: the column stays nullable (no `NOT NULL` to
satisfy), and there is no production deployment of this schema yet, so no
existing row's `project_id` can be orphaned by the new constraint.
**Consequence worth tracking:** since nothing in this codebase creates a
real `project` row yet (there is no Project CRUD — `AssignMeeting`'s
Project check still goes through the `src/meetings/playbook-lookup.ts`
stand-in, not a real table lookup), any code path that sets
`meeting.project_id` to a non-null value against a *real* Postgres database
today will now fail the foreign key unless a real `project` row already
exists. The hermetic pg-mem test harness
(`src/meetings/test-support/pg-mem-pool.ts`) deliberately does **not**
enforce this particular FK in-memory — pg-mem enforces foreign keys (unlike
leaving the column a bare `uuid`), and every existing test
(consent/meeting/transcript-upload) inserts a synthetic `project_id` not
backed by a real row — see that file's own comment. Once the
Project/Playbook Setup spec ships real Project CRUD, this divergence should
be revisited: either seed a real `project` row in those tests, or add the
FK to the in-memory schema too.

## Configuration contract (environment variables)

| Variable | Defined in | Breaking change is... | Required path |
|---|---|---|---|
| `PORT` | `src/config.ts`, `.env.example` | Changing the default or its meaning | Note in the PR body; this is a deploy-time concern, not a data concern |
| `DATABASE_URL` | `src/config.ts`, `.env.example` | Changing the expected connection-string shape | Document the new shape in `.env.example` and the PR body |
| `VEXA_API_URL`, `VEXA_API_KEY` | `.env.example` | Renaming or repurposing these without updating every reader | Grep for the variable name before renaming; update `.env.example` and `README.md` in the same PR |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | `.env.example` | Same as above | Same as above |
| `LINEAR_API_KEY` | `.env.example` | Same as above | Same as above |
| `LLM_PROVIDER`, `ANTHROPIC_API_KEY` | `.env.example` | Same as above | Same as above |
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
