# 5. Client keys receive evaluated values, never rules

Status: accepted

## Context

Browsers and mobile apps need flags too, but anything shipped to them is public. Rules reveal more than intended: segment member lists, customer ids in targets, internal email domains, plans for unreleased features.

## Decision

Two key kinds per environment. Server keys (`sy_server_…`) may download the snapshot. Client keys (`sy_client_…`) may only call `POST /sdk/v1/evaluate` with a context and get back values, variation keys and the reason kind.

- Flags are server-side only until someone marks them as available to client keys. For a client key, other flags look like they do not exist.
- Rule ids are stripped, because they are often descriptive.
- `TARGET_MATCH` is reported as `RULE_MATCH`, so the key cannot be used to test which user ids are individually targeted.

Keys are stored as SHA-256 digests with a short prefix for recognition; the secret is shown once. Revocation takes effect on the next request.

## Consequences

- A client key is effectively public. Anyone holding it can list the client-side flags and, by forging contexts (`email: someone@yourcompany.com`), see every value those flags can serve. Mark a flag client-side only if all of its variations are fine to show to anyone.
- Client evaluation is a network call. `fetchFlags` returns `null` on any failure so callers keep their defaults.
- The context comes from the client and can be forged. Client-side flags are for presentation, never for authorization.
