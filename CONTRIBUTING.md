# Contributing

## Setup

See "Development" in the README. PostgreSQL for development and tests runs in Docker on port 5434; the init script creates the `switchyard_test` database.

## Checks

```bash
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test && pnpm test:integration && pnpm test:e2e
```

Integration and E2E tests never delete data (the audit table forbids it). Give records you create unique keys and read current versions instead of assuming a fresh database.

## Rules that keep evaluation trustworthy

- The evaluator stays pure and dependency-free. Anything that changes which bucket or variation a context gets is a breaking change for live rollouts: it needs an ADR and a major version.
- Every write path: check the role (including whether the change reaches a protected environment), require the version where there is one, validate references, bump `configVersion`, write the audit entry, all in one transaction.
- A migration that adds a table must grant it to `switchyard_app`. Run `pnpm --filter @switchyard/server db:check` with `SHADOW_DATABASE_URL` set to confirm migrations match the schema.
- Schema changes go through `prisma migrate dev`; never edit an applied migration.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/). Releases follow semantic versioning; `CHANGELOG.md` is updated in the same pull request.
