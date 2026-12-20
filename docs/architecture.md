# Architecture

## Components

```mermaid
flowchart LR
  subgraph Clients
    D[Dashboard<br/>React SPA]
    S[Service with<br/>@switchyard/sdk]
    B[Browser app<br/>fetchFlags]
  end
  subgraph Server[Switchyard server · Fastify]
    A[Admin API<br/>/api/*<br/>session cookie]
    K[SDK API<br/>/sdk/v1/*<br/>API key]
    E[[evaluator]]
    C[(Snapshot cache<br/>per environment)]
  end
  P[(PostgreSQL)]
  D -- JSON, SameSite=Strict --> A
  S -- GET config, If-None-Match --> K
  B -- POST evaluate --> K
  A --> P
  K --> C --> P
  K --> E
  S -. local .-> E2[[evaluator]]
```

| Part                 | Responsibility                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/evaluator` | Pure evaluation: targets, rules, segments, rollouts. No I/O, no dependencies. Used by the server (preview, client evaluation) and the SDK. |
| `packages/sdk`       | Polls the snapshot, evaluates locally, keeps the last good snapshot, reports changes. `fetchFlags` for client keys.                        |
| `apps/server`        | Admin API, SDK API, sessions, RBAC, audit, snapshot cache. Serves the built dashboard in production.                                       |
| `apps/dashboard`     | Admin UI. Talks only to the admin API.                                                                                                     |

## Evaluation order

1. Flag missing, or context without `key` → caller's fallback, reason `ERROR`.
2. Environment disabled → off variation, reason `OFF`.
3. Context key in an individual target → that variation, `TARGET_MATCH`.
4. Rules top to bottom; a rule matches if all its clauses match. Serve a variation or a rollout. `RULE_MATCH`.
5. Fallthrough: a variation or a rollout. `FALLTHROUGH`.

Segment membership: excluded wins, then included, then any of the segment's rules. Evaluation never throws: a malformed flag returns the fallback with `MALFORMED_FLAG`.

## A change, end to end

```mermaid
sequenceDiagram
  participant U as Editor (dashboard)
  participant A as Admin API
  participant P as PostgreSQL
  participant S as SDK (poll)
  U->>A: PATCH /api/flags/new-checkout/environments/staging {version: 4, ...}
  A->>A: session → role → can edit staging?
  A->>P: BEGIN
  A->>P: validate variations and segment references
  A->>P: UPDATE ... WHERE version = 4 (0 rows → 409)
  A->>P: UPDATE Environment SET configVersion + 1
  A->>P: INSERT AuditLog (before, after)
  A->>P: COMMIT
  A-->>U: 200 {version: 5}
  S->>A: GET /sdk/v1/config If-None-Match: "env:41"
  A->>P: SELECT configVersion (now 42)
  A->>P: build snapshot (REPEATABLE READ), cache it
  A-->>S: 200 ETag "env:42"
  S->>S: swap snapshot, emit onChange([new-checkout])
```

## Data model

| Table             | Notes                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------- |
| `Environment`     | `protected` (owners only), `configVersion` (snapshot ETag).                            |
| `Flag`            | Variations (JSON), salt, archived. Shared across environments.                         |
| `FlagEnvironment` | Per-environment state: enabled, off variation, targets, rules, fallthrough, `version`. |
| `Segment`         | Included, excluded, rules. Shared; a change bumps every environment's `configVersion`. |
| `User`, `Session` | scrypt password hash; session id is the SHA-256 of the cookie token.                   |
| `ApiKey`          | Kind, environment, SHA-256 digest, prefix, last used, revoked.                         |
| `AuditLog`        | Append-only by trigger.                                                                |

Rules and targets are JSON columns validated by zod on write. They are always read and written together with their flag-environment row, never queried by content, so normalising them into tables would add joins without adding a query.

## Failure modes

| Failure                                           | Behaviour                                                                                                                                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server down or slow                               | SDKs keep evaluating against the last good snapshot (status `stale`) and back off exponentially with jitter, up to 5 minutes. A new process with no snapshot uses `bootstrap` if given, otherwise the caller's fallbacks (status `failed`). |
| Server returns a malformed snapshot               | Every flag and segment is validated before the swap; on failure the previous snapshot stays (status `stale`).                                                                                                                               |
| Overlapping refreshes, or an older response late  | Concurrent `refresh()` calls share one request, and a response with a lower version than the snapshot in use is ignored.                                                                                                                    |
| Rate limited                                      | The server answers 429 with `Retry-After`; the SDK waits at least that long before the next poll.                                                                                                                                           |
| Flag value has the wrong JSON type for the caller | `detail()` returns the fallback with `MALFORMED_FLAG` instead of handing a string to code that expects a boolean.                                                                                                                           |
| Two editors save the same flag                    | The second gets 409 and can load the latest version.                                                                                                                                                                                        |
| Database down                                     | Admin API and SDK API return errors; SDKs keep serving. `/readyz` reports 503 so a load balancer stops routing.                                                                                                                             |
| Key leaked                                        | Revoke it; the next request with it gets 401.                                                                                                                                                                                               |

## Scaling

- **Instances**: stateless; any number behind a load balancer. The snapshot cache is per instance and validated against `configVersion` on each request.
- **Polling load**: N SDK instances × 1 request per 30 s. When nothing changed each costs an API-key lookup and one indexed row read. 10,000 SDK instances is about 330 requests/s of 304s.
- **Rate limits**: per client address (`SDK_RATE_LIMIT_PER_MINUTE`, default 3,000), in memory per instance. Services behind one NAT share an address; at a 30 s poll the default covers about 1,500 of them. Browsers calling `/evaluate` each count from their own address.
- **Snapshot size**: every flag of an environment in one document. Thousands of flags with large target lists would call for per-flag ETags or deltas.
- **Next steps**: server-sent events for near-instant propagation, `LISTEN/NOTIFY` to invalidate caches without the per-request version read, audit partitioning for retention.
