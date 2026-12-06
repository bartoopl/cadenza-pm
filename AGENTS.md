# Agent instructions

Cadenza is an open-source AI agent that acts as a project manager for dev
teams and agencies — it joins meetings, turns the conversation into decisions,
agent-ready issues, client questions and risks, schedules and delegates work
to a coding agent, and keeps the client loop closed, all gated behind human
approval. Stack: Node.js >=20, TypeScript (strict, ESM/NodeNext), PostgreSQL
as its own data store (Linear remains the system of record for Issues),
Docker Compose for local development.

Business design lives in `.ai/specs/`: the App Spec
(`2026-12-06-app-spec-cadenza.md`) defines the domain model and the external
integrations Cadenza builds on (Vexa, Linear, Google Calendar/Gmail, a coding
agent, an LLM provider); each feature spec is the design doc for one slice of
behavior. Read the relevant spec before implementing or changing behavior it
describes, and update it in the same PR if the change affects what it
documents.

## Task-routing table

| When the task involves… | Read first | Key rules |
|---|---|---|
| The HTTP/API layer | `src/index.ts` | `createApp()` builds the server for both the real entrypoint and tests; do not duplicate route logic — add routes inside `createApp`. |
| Configuration / environment variables | `src/config.ts` | All env access goes through `requireEnv`; add new variables there, document them in `.env.example`, and never read `process.env` directly elsewhere. |
| Database access | `src/db.ts`, `migrations/` | The shared `pool` (`pg.Pool`) is the only DB entry point; schema changes are `node-pg-migrate` migrations under `migrations/`, run with `npm run migrate up`. |
| Tests | `src/*.test.ts` | Vitest (`npm test`); the HTTP test in `src/index.test.ts` boots `createApp()` on an ephemeral port — follow that pattern for new endpoint tests. |
| Domain behavior / business rules | `.ai/specs/2026-12-06-app-spec-cadenza.md`, the matching feature spec in `.ai/specs/` | A feature spec is the design authority for its area; implement against it, and flag a spec gap instead of guessing. |
| Local dev environment / Docker | `docker-compose.yml`, `Dockerfile`, `.env.example` | `db` + `app` services; `DATABASE_URL` and `PORT` are the only required runtime env vars today. |
| CI / validation / agent pipeline config | `package.json` scripts, `.ai/agentic.config.json`, `SDLC.md` | The validation gate is `npm run typecheck && npm run lint && npm test && npm run build`, in that order; keep the config and `SDLC.md` in sync when it changes. |

## Validation gate

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Any non-zero exit fails the gate. Run it before opening or updating a PR.

## Conventions

- TypeScript strict mode, ESM with NodeNext resolution — relative imports
  need an explicit `.js` extension (e.g. `import { config } from "./config.js"`).
- No comments unless they carry a non-obvious *why* (a constraint, invariant,
  or workaround); well-named code and the spec it implements carry the *what*.
- No speculative abstraction: this repo starts from a single `src/` module
  set and grows modules only as the feature specs in `.ai/specs/` require them.

## Further reading

- [`SDLC.md`](SDLC.md) — ticket flow, label state machine, QA gate, claim protocol.
- [`CODE_REVIEW.md`](CODE_REVIEW.md) — review checklist `om-code-review` applies.
- [`BACKWARD_COMPATIBILITY.md`](BACKWARD_COMPATIBILITY.md) — protected contract surfaces.
- [`.ai/agentic.config.json`](.ai/agentic.config.json) — the config every pipeline skill reads.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contributor setup and PR expectations.
