# Code review checklist

This is the repo-specific checklist `om-code-review` applies on top of its
built-in review (correctness, security, breaking changes). It reflects what
this codebase actually looks like today and should grow as the codebase does.

## Review priorities, in order

1. **Correctness against the governing spec.** Behavior described in
   `.ai/specs/2026-12-06-app-spec-cadenza.md` or a feature spec under
   `.ai/specs/` is the source of truth — a diff that contradicts it without
   updating the spec in the same PR is a blocker, not a nit.
2. **Security.** Input from meeting transcripts, client email, and tracker
   webhooks is untrusted external content; never execute or interpolate it
   into a shell command, SQL string, or LLM system prompt without going
   through a parameterized/typed boundary.
3. **Contracts.** Changes to anything listed in `BACKWARD_COMPATIBILITY.md`
   need the documented migration path, not a silent break.

## Repo-specific checks

- **Environment access** goes through `requireEnv` in `src/config.ts`. A PR
  that reads `process.env` directly anywhere else is a correctness finding —
  it bypasses the single source of required/defaulted config and the
  `.env.example` documentation it implies.
- **Database access** goes through the shared `pool` in `src/db.ts`. A new
  `pg.Pool` or ad hoc client elsewhere in the app is a correctness finding
  (connection leak risk, and it bypasses whatever pooling/retry policy the
  shared client ends up with).
- **SQL** is parameterized (`pool.query(text, params)`), never built with
  string interpolation of request- or transcript-derived data — this is a
  security finding regardless of whether the specific input looks safe today.
- **Schema changes** are `node-pg-migrate` migrations under `migrations/`,
  each with a working `down`. A migration without a tested rollback path is a
  `risk-high` finding per `SDLC.md`.
- **New HTTP routes** are added inside `createApp()` in `src/index.ts`, not as
  a second server instance — the test suite boots `createApp()` directly and
  a second entrypoint would go untested.
- **Tests** accompany behavior changes (Vitest, `*.test.ts` beside the module
  under test). A PR that changes `src/index.ts` behavior without touching
  `src/index.test.ts` is a test-coverage finding unless the PR explains why.
- **Module boundaries**: this repo deliberately has no `adapters/` or
  `modules/` directories yet (see the App Spec's §4.5 module architecture).
  Adding one before a feature spec actually calls for it is a
  premature-abstraction finding — the first feature implementation should
  introduce exactly the structure its own spec needs, not a scaffold for
  future features.

## Severity guidance

- **Blocker** — contradicts a confirmed spec without updating it; bypasses
  `requireEnv` or the shared `pool`; unparameterized SQL/shell/prompt
  construction from untrusted input; a schema migration with no rollback.
- **Major** — missing tests for new/changed behavior; a new module boundary
  not justified by the feature spec being implemented.
- **Minor** — style/naming inconsistent with the rest of `src/`; a comment
  that restates what the code already says.

## Validation gate

Every PR must pass, in order: `npm run typecheck`, `npm run lint`, `npm test`,
`npm run build` (see `SDLC.md` and `.ai/agentic.config.json`). A review that
finds the gate red reports it as a blocker alongside the code findings, not
instead of them.
