# Security

Report vulnerabilities privately through GitHub's "Report a vulnerability" on this repository. Please do not open public issues for them.

## Threat model

| Asset or entry point | Protection                                                                                                                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin sessions       | 32-byte random token in an `HttpOnly`, `SameSite=Strict`, `Secure` cookie; only its SHA-256 is stored. Sessions expire (12 h by default) and are deleted on sign-out.                         |
| Cross-site requests  | Mutations need `SameSite=Strict` cookies, a matching `Origin` when present, and a JSON content type, which cross-site forms cannot send without a CORS preflight. No CORS headers are served. |
| Passwords            | scrypt (N=2^15, r=8, p=1) with a random salt. Unknown emails are checked against a dummy hash so they take as long as a wrong password.                                                       |
| Brute force          | Sign-in is limited to 10 attempts per minute per address and account. SDK endpoints are limited per key.                                                                                      |
| Authorization        | Every admin route checks the role on the server; the dashboard only mirrors it. Protected environments need owners for flag changes and keys.                                                 |
| API keys             | 192-bit random secrets with a kind prefix; only the SHA-256 is stored. Client keys cannot read rules. Revocation is immediate.                                                                |
| Audit integrity      | Database trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on the audit table for every role.                                                                                                 |
| Input                | All bodies, params and queries validated by zod; body limit 512 KB; flag references (variations, segments) validated before writing.                                                          |
| Logs                 | `Authorization` and `Cookie` headers are redacted.                                                                                                                                            |

## Known limits

- Client keys are public by design, and contexts from browsers can be forged. Never use a client-side flag for access control.
- The trigger stops the application and normal database users; a database superuser can still disable it. Ship audit entries to external storage if you need protection against database administrators.
- `SEED_DEMO=true` creates accounts with a published password. It is for local use only.
