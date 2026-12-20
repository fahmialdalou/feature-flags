# 2. Deterministic bucketing with MurmurHash3 and a per-flag salt

Status: accepted

## Context

A percentage rollout has to give the same user the same answer on every server, in every SDK, without storing assignments. Growing a rollout from 10 % to 30 % must not move users who already have the feature out of it. Two flags rolled out at 50 % should not select the same half of the users.

## Decision

`bucket = floor(murmur3_32("{flagKey}.{salt}.{value}") / 2^32 × 100000)`. The value is the context key, or another attribute named by `bucketBy` (for example a session or company id). Weights are integers out of 100,000, so 0.001 % steps are possible and the sum is checked exactly. Variations take consecutive bucket ranges in the order listed.

## Consequences

- Assignment is a pure function: no storage, the same on every platform. The tests pin MurmurHash3 reference vectors so a port to another language can be verified.
- Raising a rollout only adds buckets, so nobody flips back. Reordering variations or changing the salt reshuffles everyone; the UI does not offer either.
- If the `bucketBy` attribute is missing, a rule does not match and the fallthrough serves the off variation, rather than silently bucketing on an empty string.
