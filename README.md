# Switchyard

Self-hosted feature flags for teams that need to know **who changed what, in which environment, and what it looked like before**. Percentage rollouts are deterministic, production is protected, and every change lands in an audit log that the database itself refuses to rewrite.

![Flag in production: rules for staff and beta testers, a 30 % rollout, and a live preview](docs/screenshots/flag-production.png)

## What it does

- **Flags per environment.** Development, staging and production each have their own on/off state, targets, rules and fallthrough. Production is _protected_: editors can preview it, only owners can change it.
- **Targeting.** Individual context keys, attribute rules (`country is one of DE, AT`, `plan ≥ 3`, `email ends with @company.com`), and reusable segments. The first matching rule wins.
- **Deterministic rollouts.** MurmurHash3 over flag key, salt and user puts each user in one of 100,000 buckets. The same user gets the same answer on every server, and raising a rollout from 10 % to 30 % never takes the feature away from anyone who had it ([ADR 2](docs/decisions/0002-deterministic-bucketing.md)).
- **No lost edits.** Saves carry the version they started from; a concurrent change returns 409 instead of silently overwriting ([ADR 3](docs/decisions/0003-optimistic-concurrency.md)).
- **Audit log with diffs.** Each change and its audit entry commit in one transaction, and a trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on the log ([ADR 4](docs/decisions/0004-append-only-audit-in-the-same-transaction.md)).
- **Roles and API keys.** Viewer, editor, owner. Server keys download rules for local evaluation; client keys only receive evaluated values, so rules never reach a browser ([ADR 5](docs/decisions/0005-client-keys-get-values-only.md)).

| Flags across environments                | Audit log with before/after                                   |
| ---------------------------------------- | ------------------------------------------------------------- |
| ![Flag list](docs/screenshots/flags.png) | ![Audit diff of a rollout change](docs/screenshots/audit.png) |

Screenshots are taken from the running app by `apps/dashboard/scripts/screenshots.ts`.

## How it fits together

```mermaid
flowchart LR
  D[Dashboard] -->|admin API| S[Switchyard server]
  S --> P[(PostgreSQL)]
  SV[Your service + SDK] -->|poll snapshot, ETag| S
  SV -. evaluates locally .-> SV
  BR[Browser] -->|client key: values only| S
```

Services evaluate **in process** against a snapshot they refresh with `If-None-Match`; an unchanged poll is a 304 that costs one indexed row read. If the server is down, they keep the last good snapshot ([ADR 1](docs/decisions/0001-local-evaluation-with-polled-snapshots.md)). PostgreSQL is the only dependency ([ADR 6](docs/decisions/0006-postgres-only.md)). Details: [docs/architecture.md](docs/architecture.md).

## Run it

Needs Docker.

```bash
docker compose up --build
```

Open <http://localhost:4000> and sign in as `owner@switchyard.test`, `editor@switchyard.test` or `viewer@switchyard.test` with the password `switchyard-demo`. These demo accounts are created only because `SEED_DEMO=true` is set in `compose.yaml`; never enable it on a reachable server. The app container runs as a non-root user with a read-only file system.

### Development

Needs Node 22 and pnpm 12.

```bash
pnpm install
docker compose up -d postgres
cp .env.example apps/server/.env
pnpm --filter "./packages/**" build
pnpm --filter @switchyard/server db:migrate
pnpm --filter @switchyard/server db:seed   # prints two development API keys once
pnpm dev                                    # API on :4000, dashboard on :5173
```

## Use it from a service

```ts
import { createClient } from '@switchyard/sdk';

const flags = createClient({
  baseUrl: 'https://flags.internal.example',
  serverKey: process.env.SWITCHYARD_SERVER_KEY!,
});
await flags.ready(); // resolves after the first attempt; never rejects

const context = { key: user.id, country: user.country, plan: user.planLevel };
if (flags.variation('new-checkout', context, false)) {
  // ...
}

const ranking = flags.detail('search-ranking', context, { model: 'bm25' });
// { value, variation, reason: { kind: 'RULE_MATCH', ruleId: 'beta', ... } }

flags.onChange(({ changed }) => log.info({ changed }, 'flags updated'));
```

`variation` never throws and never waits for the network. Until a snapshot exists, for unknown flags, and for values of the wrong JSON type, it returns your fallback. For short-lived processes pass `poll: false`; for cold starts without the network, pass a `bootstrap` snapshot.

From a browser, with a client key:

```ts
import { fetchFlags } from '@switchyard/sdk';
const result = await fetchFlags({ baseUrl, clientKey, context: { key: visitorId } });
const showBanner = result?.['free-shipping-banner']?.value ?? '';
```

## API

| Method               | Path                                        | Auth                       | Purpose                                                       |
| -------------------- | ------------------------------------------- | -------------------------- | ------------------------------------------------------------- |
| `POST`               | `/api/auth/login`, `/api/auth/logout`       | – / session                | Session cookie (`HttpOnly`, `SameSite=Strict`)                |
| `GET`                | `/api/flags`, `/api/flags/:key`             | session                    | List, detail with every environment                           |
| `POST`               | `/api/flags`                                | editor                     | Create (disabled everywhere)                                  |
| `PATCH`              | `/api/flags/:key/environments/:env`         | editor; owner if protected | Change state, targets, rules, fallthrough. Requires `version` |
| `POST`               | `/api/flags/:key/environments/:env/preview` | session                    | Evaluate a context against saved rules                        |
| `GET` `POST` `PATCH` | `/api/segments[/:key]`                      | session / editor           | Segments                                                      |
| `GET` `POST`         | `/api/environments/:env/keys`               | editor; owner if protected | API keys; the secret is returned once                         |
| `DELETE`             | `/api/keys/:id`                             | as above                   | Revoke                                                        |
| `GET`                | `/api/audit`                                | session                    | Newest first, cursor pagination, filter by entity             |
| `GET`                | `/sdk/v1/config`                            | server key                 | Snapshot with `ETag`, 304 when unchanged                      |
| `POST`               | `/sdk/v1/evaluate`                          | server or client key       | Evaluated values for a context                                |

## Tests

```bash
pnpm test               # 24 unit: evaluator (hash vectors, rollout accuracy, stickiness), SDK (polling, ETag, backoff, fallbacks)
pnpm test:integration   # 31 against PostgreSQL: auth, RBAC matrix, 409s, audit immutability, key scopes, SDK contract
pnpm test:e2e           # 8 Playwright flows with axe WCAG 2.2 AA checks
```

The SDK contract test starts the server, evaluates 200 contexts with the SDK locally and through the API, and requires identical results for every flag.

## Trade-offs and limits

- **Propagation is not instant.** SDKs see a change within one poll interval (30 s by default). Server-sent events are the planned next step.
- **One snapshot per environment.** Fine for hundreds of flags; very large target lists would need per-flag deltas.
- **No experiment analysis.** Switchyard assigns variations; measuring their effect belongs in your analytics.
- **No SSO.** Email and password with scrypt; OIDC would replace the login route.
- **Audit retention** needs table partitioning, because rows cannot be deleted.

See [SECURITY.md](SECURITY.md) for the threat model and [CONTRIBUTING.md](CONTRIBUTING.md) for how to work on it.

## Licence

MIT
