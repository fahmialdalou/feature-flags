# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Security

- `SEED_DEMO=true` is rejected unless `SESSION_SECURE_COOKIE=false`, so demo accounts cannot be enabled on an HTTPS deployment.
- The server refuses to start without `SEED_DEMO` while demo accounts still accept the published demo password.

## [0.1.0] - 2026-12-20

### Added

- Evaluator with individual targets, attribute rules, segments, percentage rollouts with `bucketBy`, and typed reasons.
- Server: admin API with sessions, viewer/editor/owner roles, protected environments, optimistic concurrency, append-only audit log; SDK API with ETag snapshots and client-key evaluation.
- TypeScript SDK with local evaluation, polling, backoff, last-known-good fallback, bootstrap and change events.
- Dashboard for flags, rules, rollouts, previews, segments, API keys and the audit log.
- Unit, integration and E2E tests (with axe), Docker image, Compose stack and CI.
- Per-flag `clientSide` setting: client keys only see flags that opt in.
- Setup CLI (`create-user`, `create-environment`) for deployments without demo data.
- Typed values (text, number, true/false) for "is one of" conditions.

### Security

- Owners are required for archiving or exposing a flag that is live in a protected environment, and for editing a segment its rules use.
- The application connects as a role without ownership of the tables, and with only `SELECT` and `INSERT` on the audit log.
- `TRUST_PROXY` defaults to off. Sign-in is limited per address and per account. SDK requests are limited per address.
- The SDK validates every flag in a snapshot before using it, shares concurrent refreshes and ignores older responses.
