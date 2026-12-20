# 3. Optimistic concurrency per flag and environment

Status: accepted

## Context

Two people editing the same flag is normal. With last-write-wins, the second save silently removes the first person's rule, and production serves something nobody reviewed.

## Decision

Each flag-environment row has a `version`. A save sends the version it was based on; the server updates `WHERE version = ?` and increments it. Zero rows updated means someone else saved first: 409 with the current version, and the dashboard offers to load it. Segments work the same way.

Locks are per flag and environment, not per flag: changing staging never conflicts with production.

## Consequences

- No lost updates, and no lock held while someone thinks in the browser.
- The user redoes their change on top of the new version. A field-level merge would be friendlier; it is not worth the complexity at this scale.
- Tested by four concurrent writers with the same version: exactly one succeeds.
