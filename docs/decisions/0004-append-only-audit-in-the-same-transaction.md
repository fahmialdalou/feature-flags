# 4. Append-only audit log, written in the same transaction as the change

Status: accepted

## Context

For flags, "who turned this on in production, and what did it look like before?" is the first question in every incident. An audit log is only useful if it is complete and cannot be edited afterwards.

## Decision

- Every write path calls `audit(tx, …)` with the transaction that makes the change. If either fails, both roll back.
- Entries store the actor, action, entity, environment and full before/after state as JSON.
- A trigger in the migration rejects `UPDATE`, `DELETE` and `TRUNCATE` on `AuditLog` for every database user, including the application.

## Consequences

- A change without an entry cannot be committed, and an entry for a change that was rolled back cannot exist (tested: a 409 leaves no entry).
- Retention cannot be done by deleting rows. That needs partitioning by month and detaching old partitions by an operator, which is documented as future work.
- Tests cannot clean up: they create uniquely named data and never assume an empty database.
