# Contributing to Cadenza

Thanks for considering a contribution — Cadenza is open source and built with the
community in mind. This doc covers the practical side of getting a change in.

## Project shape

- Business spec: [`.ai/specs/2026-12-06-app-spec-cadenza.md`](.ai/specs/2026-12-06-app-spec-cadenza.md)
- Per-feature specs: [`.ai/specs/`](.ai/specs/)
- Stack: Node.js >=20, TypeScript (strict), PostgreSQL, Docker Compose

Read the App Spec first if you're proposing new behavior — it defines the domain
model, the external integrations Cadenza builds on (Vexa, Linear, Google
Calendar/Gmail, a coding agent, an LLM provider), and the invariants every
feature spec has to respect. A feature spec under `.ai/specs/` is the design
doc for its area; please open or update one for anything beyond a small fix.

## Getting set up

```bash
cp .env.example .env   # fill in real credentials
npm install
docker compose up -d db
npm run migrate up
npm run dev
```

## Before opening a PR

Run the full validation gate locally — it's the same one CI runs:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Making changes

- Keep PRs scoped to one feature or fix. Large changes are easier to review
  in smaller, sequential pieces.
- Add or update tests for behavior you change.
- Follow the existing code style (enforced by `npm run lint`); no new ESLint
  warnings.
- If a change affects documented behavior in a feature spec, update the spec
  in the same PR.
- Write commit messages and PR descriptions that explain *why*, not just *what*.

## Reporting bugs / proposing features

Please open a GitHub issue. For a bug, include steps to reproduce and what you
expected instead. For a feature, a short problem statement is more useful than
a solution sketch — we'll work out the design together, possibly starting from
one of the existing feature specs.

## Code of Conduct

Participation in this project is governed by our
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions are licensed under the
project's [Apache 2.0 license](LICENSE).
