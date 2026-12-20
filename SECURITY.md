# Security

Report vulnerabilities privately through [GitHub security advisories](https://github.com/fahmialdalou/feature-flags/security/advisories/new). Expect a first response within a week. Please do not open public issues for them.

## Threat model

| Asset or entry point | Protection                                                                                                                                                                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin sessions       | 32-byte random token in an `HttpOnly`, `SameSite=Strict`, `Secure` cookie; only its SHA-256 is stored. Sessions expire (12 h by default) and are deleted on sign-out.                                                                                                                                                                  |
| Cross-site requests  | Mutations need `SameSite=Strict` cookies, a matching `Origin` when present, and a JSON content type, which cross-site forms cannot send without a CORS preflight. No CORS headers are served.                                                                                                                                          |
| Passwords            | scrypt (N=2^15, r=8, p=1) with a random salt. Unknown emails are checked against a dummy hash so they take as long as a wrong password.                                                                                                                                                                                                |
| Brute force          | Sign-in: 30 attempts per minute per address across all accounts, and 10 failures per account in 15 minutes from any address. At most 4 password checks run at once. SDK endpoints: 3,000 requests per minute per address, so forged keys get no fresh allowance. Addresses come from the socket unless `TRUST_PROXY` names your proxy. |
| Authorization        | Every admin route checks the role on the server; the dashboard only mirrors it. Anything that changes what a protected environment serves needs an owner: its flag settings and keys, archiving or exposing a flag that is on there, and editing a segment its rules use.                                                              |
| API keys             | 192-bit random secrets with a kind prefix; only the SHA-256 is stored. Client keys cannot read rules, see only flags marked client-side, and get a coarse reason. Revocation is immediate.                                                                                                                                             |
| Audit integrity      | A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on the audit table. The application connects as `switchyard_app`, which has only `SELECT` and `INSERT` on it and does not own it, so it cannot disable the trigger.                                                                                                                |
| Input                | All bodies, params and queries validated by zod; body limit 512 KB, 8 MB for target and segment lists; flag references (variations, segments) validated before writing. Lookups by key ignore inherited properties such as `constructor`.                                                                                              |
| Logs                 | `Authorization` and `Cookie` headers are redacted.                                                                                                                                                                                                                                                                                     |

## Known limits

- Client keys are public by design, and contexts from browsers can be forged. Never use a client-side flag for access control.
- The table owner (the migration role) and superusers can still disable the trigger. The protection only holds if the application uses a separate role, as `compose.yaml` does. Ship audit entries to external storage if you need protection against database administrators.
- Rate limits and the account lockout live in each instance's memory. Behind N instances they are up to N times looser, and a restart resets them.
- Running with `TRUST_PROXY=true` lets any client choose its address and defeats the per-address limits. Name your proxy instead.
- `SEED_DEMO=true` creates accounts with a published password. It is for local use only.
