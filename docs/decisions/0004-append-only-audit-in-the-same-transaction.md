# 4. Append-only audit log, written in the same transaction as the change

Status: accepted

## Context

For flags, "who turned this on in production, and what did it look like before?" is the first question in every incident. An audit log is only useful if it is complete and cannot be edited afterwards.

## Decision

- Every change to flags, segments, environments, users and API keys, and every sign-in and sign-out, calls `audit(tx, …)` with the transaction that makes the change. If either fails, both roll back. A patch that changes nothing writes nothing. Failed sign-ins are not audited (there is no actor); they go to the structured log.
- Entries store the actor, action, entity, environment and full before/after state as JSON.
- A trigger in the migration rejects `UPDATE`, `DELETE` and `TRUNCATE` on `AuditLog`.
- The application runs as its own role (`switchyard_app`), granted `SELECT` and `INSERT` on the log and nothing more. A trigger alone is not enough: the table owner can `ALTER TABLE … DISABLE TRIGGER`. Only the migration role owns the tables.

## Consequences

- A change without an entry cannot be committed, and an entry for a change that was rolled back cannot exist (tested: a 409 leaves no entry).
- Retention cannot be done by deleting rows. That needs partitioning by month and detaching old partitions by an operator, which is documented as future work.
- Tests cannot clean up: they create uniquely named data and never assume an empty database.
- Operators must keep the two roles apart. If the application connects as the owner, the trigger still catches bugs but not a compromised application.
- New tables need explicit grants to `switchyard_app` in their migration.
