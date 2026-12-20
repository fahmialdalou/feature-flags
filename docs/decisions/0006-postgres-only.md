# 6. PostgreSQL only, no cache or message broker

Status: accepted

## Context

Flag servers often add Redis for snapshot caching and pub/sub for change propagation. Each extra system is one more thing to run, secure and keep consistent.

## Decision

PostgreSQL is the only dependency. Each instance caches the snapshot per environment in memory and checks `configVersion` (one indexed row) per SDK request to know whether its copy is current. Snapshots are built in a `REPEATABLE READ` transaction so flags and segments come from the same moment. Concurrent requests after a change share one build, and the cache only ever moves to a higher version.

## Consequences

- Any number of stateless instances behind a load balancer stay consistent with no coordination.
- Every SDK request still reads one row. At thousands of polling SDKs per second this becomes the bottleneck; the fix is a short in-process TTL on the version, or `LISTEN/NOTIFY` to push invalidations, both possible without a new system.
