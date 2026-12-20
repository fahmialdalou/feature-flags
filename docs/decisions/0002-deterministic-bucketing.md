# 2. Deterministic bucketing with MurmurHash3 and a per-flag salt

Status: accepted

## Context

A percentage rollout has to give the same user the same answer on every server, in every SDK, without storing assignments. Growing a rollout from 10 % to 30 % must not move users who already have the feature out of it. Two flags rolled out at 50 % should not select the same half of the users.

## Decision

`bucket = floor(murmur3_32("{flagKey}.{salt}.{value}") / 2^32 × 100000)`. The value is the context key, or another attribute named by `bucketBy` (for example a session or company id). Weights are integers out of 100,000, so 0.001 % steps are possible and the sum is checked exactly. Variations take consecutive bucket ranges in the order listed.

## Consequences

- Assignment is a pure function: no storage, the same on every platform. The tests pin MurmurHash3 reference vectors so a port to another language can be verified.
- In a two-way rollout, raising one side only adds buckets to it, so nobody who had the feature loses it. With three or more variations, moving weight between entries that are not next to each other shifts the ranges in between, and some users of the middle variation move. Reordering variations or changing the salt reshuffles everyone; the UI offers neither.
- If the `bucketBy` attribute is missing (or names an inherited property such as `constructor`), nobody is bucketed on an empty string. A rule with such a rollout is skipped and evaluation continues with the next rule and then the fallthrough. A fallthrough rollout serves the off variation, with reason `FALLTHROUGH` and `inRollout: false`.
