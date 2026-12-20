import { evaluate, flagFor, type Context, type Reason } from '@switchyard/evaluator';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticateApiKey } from '../auth/api-keys.js';
import type { Db } from '../db.js';
import { notFound } from '../errors.js';
import { contextSchema, keySchema } from '../schemas.js';
import type { SnapshotStore } from '../services/snapshot.js';

/**
 * Browsers learn only a coarse reason. Rule ids can describe the targeting ("staff", "enterprise-eu"), and
 * TARGET_MATCH would tell anyone holding the key which user ids are individually targeted.
 */
function reasonFor(reason: Reason, client: boolean) {
  if (!client) return reason;
  return { kind: reason.kind === 'TARGET_MATCH' ? 'RULE_MATCH' : reason.kind };
}

const etagFor = (environmentId: string, version: number) => `"${environmentId}:${String(version)}"`;

export const sdkRoutes: FastifyPluginAsyncZod<{ db: Db; snapshots: SnapshotStore; perMinute: number }> = async (
  app,
  { db, snapshots, perMinute },
) => {
  // Per client address, configurable. Not per key: one client key is shared by every visitor's browser,
  // and a per-key bucket would also hand each forged key a fresh allowance.
  const limit = { rateLimit: { max: perMinute, timeWindow: '1 minute' } };

  /** Full ruleset for server-side SDKs, which evaluate locally. Polled with If-None-Match. */
  app.get('/config', { config: limit }, async (request, reply) => {
    const key = await authenticateApiKey(db, request, ['SERVER']);
    const version = await snapshots.version(key.environmentId);
    if (version === null) throw notFound('Environment');
    const etag = etagFor(key.environmentId, version);
    void reply.header('etag', etag).header('cache-control', 'private, no-cache');
    if (request.headers['if-none-match'] === etag) return reply.status(304).send();

    const snapshot = await snapshots.get(key.environmentId);
    if (!snapshot) throw notFound('Environment');
    // The snapshot may be newer than the version read above; its own version is the honest ETag.
    void reply.header('etag', etagFor(key.environmentId, snapshot.version));
    return snapshot;
  });

  /**
   * Evaluated results for browsers and mobile apps. Client keys never see rules, segment members or targets:
   * only the variations the given context receives.
   */
  app.post(
    '/evaluate',
    {
      config: limit,
      schema: { body: z.object({ context: contextSchema, flags: z.array(keySchema).max(200).optional() }) },
    },
    async (request) => {
      const key = await authenticateApiKey(db, request, ['SERVER', 'CLIENT']);
      const snapshot = await snapshots.get(key.environmentId);
      if (!snapshot) throw notFound('Environment');
      const context = request.body.context as Context;
      const client = key.kind === 'CLIENT';
      // Client keys ship to browsers, so they only see flags marked client-side; others look nonexistent.
      const visible = (flagKey: string) => {
        const flag = flagFor(snapshot, flagKey);
        return flag && (!client || flag.clientSide === true) ? flag : undefined;
      };
      const keys = request.body.flags ?? Object.keys(snapshot.flags).filter((flagKey) => visible(flagKey));
      const results = Object.fromEntries(
        keys.map((flagKey) => {
          const evaluation = evaluate(visible(flagKey), context, snapshot.segments, null);
          return [
            flagKey,
            { value: evaluation.value, variation: evaluation.variation, reason: reasonFor(evaluation.reason, client) },
          ];
        }),
      );
      return { environment: snapshot.environment, version: snapshot.version, flags: results };
    },
  );
};
