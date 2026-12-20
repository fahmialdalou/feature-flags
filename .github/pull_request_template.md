## What and why

## How it was tested

- [ ] `pnpm lint && pnpm typecheck && pnpm test`
- [ ] `pnpm test:integration` (Postgres on port 5434)
- [ ] `pnpm test:e2e` if the dashboard changed

## Evaluation and safety

- Does this change what any existing context receives for any flag? Bucketing changes reshuffle live rollouts.
- Does it add a write path? It must check the role, take the version, and write its audit entry in the same transaction.
