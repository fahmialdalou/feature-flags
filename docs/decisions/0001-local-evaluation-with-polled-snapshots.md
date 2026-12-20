# 1. Server SDKs evaluate locally against a polled snapshot

Status: accepted

## Context

A flag check sits on the request path of every service that uses it. If each check calls the flag server, the server's latency and availability become every service's latency and availability.

## Decision

Server SDKs download a snapshot of one environment (flags, rules, segments) and evaluate in process. They poll `GET /sdk/v1/config` with `If-None-Match`; the ETag is the environment's `configVersion`, which every write to that environment (and every segment write) increments in the same transaction. Unchanged polls cost an API-key lookup by digest, one indexed row read of `configVersion`, and a 304. The key's `lastUsedAt` is written at most once a minute.

The evaluator is one package shared by the server and the SDK, so the preview in the dashboard and the SDK cannot disagree. An integration test checks this for 200 contexts.

## Consequences

- A check costs microseconds and keeps working when the server is down (last known good snapshot, or a bootstrap file).
- Changes take up to one poll interval (default 30 s) to arrive. A kill switch is not instant. Server-sent events would fix that and are the next step; polling was chosen first because it works through every proxy and needs no connection state on the server.
- Server keys can read every rule and segment member. They must stay on servers; browsers use client keys ([ADR 5](0005-client-keys-get-values-only.md)).
