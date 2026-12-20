# 5. Client keys receive evaluated values, never rules

Status: accepted

## Context

Browsers and mobile apps need flags too, but anything shipped to them is public. Rules reveal more than intended: segment member lists, customer ids in targets, internal email domains, plans for unreleased features.

## Decision

Two key kinds per environment. Server keys (`sy_server_…`) may download the snapshot. Client keys (`sy_client_…`) may only call `POST /sdk/v1/evaluate` with a context and get back values, variation keys and the reason kind. Rule ids are stripped, because they are often descriptive.

Keys are stored as SHA-256 digests with a short prefix for recognition; the secret is shown once. Revocation takes effect on the next request.

## Consequences

- A leaked client key exposes only what that key's caller could already see.
- Client evaluation is a network call. `fetchFlags` returns `null` on any failure so callers keep their defaults.
- The context comes from the client and can be forged. Client-side flags are for presentation, never for authorization.
