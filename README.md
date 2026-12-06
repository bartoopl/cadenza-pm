# Cadenza

Open-source AI agent that acts as a project manager for dev teams and agencies. It joins meetings,
turns the conversation into decisions, agent-ready issues, client questions and risks, schedules
and delegates work to a coding agent, and keeps the client loop closed — all gated behind human
approval.

Full business spec: [`.ai/specs/2026-12-06-app-spec-cadenza.md`](.ai/specs/2026-12-06-app-spec-cadenza.md).
Per-feature specs: [`.ai/specs/`](.ai/specs/).

## Status

Early scaffold — the domain features described in the specs above are being implemented
incrementally, one feature spec at a time, in the rollout order from the App Spec's Phasing
section.

## Stack

- Node.js (>=20) + TypeScript, strict mode
- PostgreSQL — Cadenza's own store (Linear remains the system of record for Issues only)
- Docker Compose for local development

## Getting started

```bash
cp .env.example .env   # fill in real credentials
npm install
docker compose up -d db
npm run migrate up
npm run dev
```

Health check: `GET /health`.

Meeting Capture & Consent API (see
[`.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md`](.ai/specs/2026-12-06-cadenza-meeting-capture-consent.md)
and [`BACKWARD_COMPATIBILITY.md`](BACKWARD_COMPATIBILITY.md) for the full
contract): `POST /calendar/connect`, `POST /meetings/:id/assign`,
`POST /meetings/:id/ignore`, `POST /meetings/:id/discard`. The real
`CalendarAdapter`/`MeetingBotAdapter` implementations call Google Calendar
and Vexa respectively, configured via the `GOOGLE_OAUTH_*`/`VEXA_*`
variables in `.env.example`; without them configured, those two routes'
underlying operations fail clearly rather than silently no-op.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Run the app with hot reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run typecheck` | Type-check without emitting |
| `npm run lint` | ESLint |
| `npm test` | Run the test suite (Vitest) |
| `npm run migrate` | Run database migrations (node-pg-migrate) |

## License

Apache 2.0 — see [`LICENSE`](LICENSE). The hosted edition (getcadenza.dev) is a separate,
managed offering on top of this same open-source core.
