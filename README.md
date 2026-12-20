# Switchyard

Self-hosted feature flags for teams that need to know **who changed what, in which environment, and what it looked like before**. Percentage rollouts are deterministic, production is protected, and every change lands in an audit log that the application cannot rewrite.

![Flag in production: rules for staff and beta testers, a 30 % rollout, and a live preview](docs/screenshots/flag-production.png)

## What it does

- **Flags per environment.** Development, staging and production each have their own on/off state, targets, rules and fallthrough. Production is _protected_: editors can preview it, but anything that changes what it serves needs an owner. That covers its flag settings and API keys, archiving a flag that is on there, exposing it to client keys, and editing a segment its rules use.
- **Targeting.** Individual context keys, attribute rules (`country is one of DE, AT`, `plan ≥ 3`, `email ends with @company.com`), and reusable segments. The first matching rule wins.
- **Deterministic rollouts.** MurmurHash3 over flag key, salt and user puts each user in one of 100,000 buckets. The same user gets the same answer on every server, and raising a two-way rollout from 10 % to 30 % never takes the feature away from anyone who had it. Rollouts with three or more variations have caveats ([ADR 2](docs/decisions/0002-deterministic-bucketing.md)).
- **No lost edits.** Saves carry the version they started from; a concurrent change returns 409 instead of silently overwriting ([ADR 3](docs/decisions/0003-optimistic-concurrency.md)).
- **Audit log with diffs.** Each configuration change, key change and sign-in or sign-out commits in one transaction with its audit entry. A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on the log. The application connects as a role that is granted only `SELECT` and `INSERT` there and does not own the table, so it cannot turn the trigger off ([ADR 4](docs/decisions/0004-append-only-audit-in-the-same-transaction.md)).
- **Roles and API keys.** Viewer, editor, owner. Server keys download rules for local evaluation. Client keys only receive evaluated values, and only for flags marked as available to client keys, so rules and server-only flags never reach a browser ([ADR 5](docs/decisions/0005-client-keys-get-values-only.md)).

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

Services evaluate **in process** against a snapshot they refresh with `If-None-Match`; an unchanged poll is a 304 that costs an API-key lookup and one indexed row read, with no snapshot work. If the server is down, they keep the last good snapshot ([ADR 1](docs/decisions/0001-local-evaluation-with-polled-snapshots.md)). PostgreSQL is the only dependency ([ADR 6](docs/decisions/0006-postgres-only.md)). Details: [docs/architecture.md](docs/architecture.md).

## Run it

Needs Docker.

```bash
docker compose up --build
```

Open <http://localhost:4000> and sign in as `owner@switchyard.test`, `editor@switchyard.test` or `viewer@switchyard.test` with the password `switchyard-demo`. These demo accounts exist only because `SEED_DEMO=true` is set in `compose.yaml`. The server refuses `SEED_DEMO=true` unless `SESSION_SECURE_COOKIE=false` (plain-HTTP local use), and refuses to start without it while any demo account still accepts the demo password. Compose publishes ports on `127.0.0.1` only. The app container runs as a non-root user with a read-only file system, and connects to PostgreSQL as `switchyard_app`, which does not own the tables. Migrations run separately as the owner.

### A real deployment

Leave `SEED_DEMO` off and create the first owner and your environments with the setup CLI. It uses the same `DATABASE_URL` as the server:

```bash
SWITCHYARD_PASSWORD='…' node dist/cli.js create-user --email you@example.com --name "Your Name" --role owner
node dist/cli.js create-environment --key production --name Production --protected
```

In the container, prefix these with `docker compose run --rm app`. Everything else is done in the dashboard.

| Variable                                      | Default      | Meaning                                                                                                                                                                           |
| --------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRUST_PROXY`                                 | `false`      | Whose `X-Forwarded-For` to believe: your proxy's address or CIDR (comma-separated), or a hop count. With `false` the socket address is used. `true` lets clients choose their IP. |
| `SDK_RATE_LIMIT_PER_MINUTE`                   | `3000`       | SDK requests per client address. One address can be a NAT in front of many services.                                                                                              |
| `LOGIN_RATE_LIMIT_PER_MINUTE`                 | `30`         | Sign-in attempts per address, across all accounts.                                                                                                                                |
| `LOGIN_MAX_FAILURES`, `LOGIN_LOCKOUT_MINUTES` | `10`, `15`   | Failed sign-ins per account, from any address, before that account must wait.                                                                                                     |
| `SESSION_TTL_HOURS`, `SESSION_SECURE_COOKIE`  | `12`, `true` | Session length; set the cookie flag to `false` only for plain-HTTP local use.                                                                                                     |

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

| Method               | Path                                        | Auth                                                       | Purpose                                                                               |
| -------------------- | ------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `POST`               | `/api/auth/login`, `/api/auth/logout`       | – / session                                                | Session cookie (`HttpOnly`, `SameSite=Strict`)                                        |
| `GET`                | `/api/auth/me`, `/api/environments`         | session                                                    | Signed-in user; environments in order                                                 |
| `GET`                | `/api/flags`, `/api/flags/:key`             | session                                                    | List, detail with every environment                                                   |
| `POST`               | `/api/flags`                                | editor                                                     | Create (disabled everywhere, server-side only by default)                             |
| `PATCH`              | `/api/flags/:key`                           | editor; owner if live in a protected environment           | Name, description; `archived` and `clientSide`                                        |
| `PATCH`              | `/api/flags/:key/environments/:env`         | editor; owner if protected                                 | Change state, targets, rules, fallthrough. Requires `version`                         |
| `POST`               | `/api/flags/:key/environments/:env/preview` | session                                                    | Evaluate a context against saved rules                                                |
| `GET` `POST` `PATCH` | `/api/segments[/:key]`                      | session / editor; owner if a protected environment uses it | Segments                                                                              |
| `GET` `POST`         | `/api/environments/:env/keys`               | editor; owner if protected                                 | API keys; the secret is returned once                                                 |
| `DELETE`             | `/api/keys/:id`                             | as above                                                   | Revoke                                                                                |
| `GET`                | `/api/audit`                                | session                                                    | Newest first, cursor pagination, filter by entity                                     |
| `GET`                | `/sdk/v1/config`                            | server key                                                 | Snapshot with `ETag`, 304 when unchanged                                              |
| `POST`               | `/sdk/v1/evaluate`                          | server or client key                                       | Evaluated values for a context; client keys get client-side flags and a coarse reason |

## Tests

```bash
pnpm test               # 37 unit: evaluator (hash vectors, rollouts, hostile keys), SDK (polling, ETag, backoff, races, validation), roles and limits
pnpm test:integration   # 49 against PostgreSQL: auth and lockout, RBAC incl. protected side doors, 409s, audit role, SDK contract
pnpm test:e2e           # 10 Playwright flows with axe WCAG 2.2 AA checks
```

The SDK contract test starts the server, evaluates 200 contexts with the SDK locally and through the API, and requires identical results for every flag.

## Trade-offs and limits

- **Propagation is not instant.** SDKs see a change within one poll interval (30 s by default). Server-sent events are the planned next step.
- **One snapshot per environment.** Fine for hundreds of flags; very large target lists would need per-flag deltas.
- **No experiment analysis.** Switchyard assigns variations; measuring their effect belongs in your analytics.
- **No SSO.** Email and password with scrypt; OIDC would replace the login route.
- **Audit retention** needs table partitioning, because rows cannot be deleted.
- **Limits are per instance.** Rate limits and the per-account sign-in lockout are kept in memory, so with N instances behind a load balancer the effective limits are up to N times higher.
- **Flag names and descriptions are last-write-wins.** Only per-environment targeting carries a version and returns 409.
- **Failed sign-ins are logged, not audited.** The audit log records who did what; failed attempts by unknown people go to the structured log.

See [SECURITY.md](SECURITY.md) for the threat model and [CONTRIBUTING.md](CONTRIBUTING.md) for how to work on it.

## Licence

MIT
