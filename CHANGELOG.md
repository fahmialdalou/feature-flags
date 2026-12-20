# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-20

### Added

- Evaluator with individual targets, attribute rules, segments, percentage rollouts with `bucketBy`, and typed reasons.
- Server: admin API with sessions, viewer/editor/owner roles, protected environments, optimistic concurrency, append-only audit log; SDK API with ETag snapshots and client-key evaluation.
- TypeScript SDK with local evaluation, polling, backoff, last-known-good fallback, bootstrap and change events.
- Dashboard for flags, rules, rollouts, previews, segments, API keys and the audit log.
- Unit, integration and E2E tests (with axe), Docker image, Compose stack and CI.
