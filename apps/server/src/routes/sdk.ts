import { evaluate, type Context } from '@switchyard/evaluator';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authenticateApiKey } from '../auth/api-keys.js';
import { digest } from '../auth/crypto.js';
import type { Db } from '../db.js';
import { notFound } from '../errors.js';
import { contextSchema, keySchema } from '../schemas.js';
import type { SnapshotStore } from '../services/snapshot.js';

const etagFor = (environmentId: string, version: number) => `"${environmentId}:${String(version)}"`;

export const sdkRoutes: FastifyPluginAsyncZod<{ db: Db; snapshots: SnapshotStore }> = async (
  app,
  { db, snapshots },
) => {
  // Limited per key, not per IP: many SDK instances can share one egress address.
  const limit = {
    rateLimit: {
      max: 600,
      timeWindow: '1 minute',
      keyGenerator: (request: FastifyRequest) => {
        const header = request.headers.authorization;
        return header ? digest(header) : request.ip;
      },
    },
  };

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
      const keys = request.body.flags ?? Object.keys(snapshot.flags);
      const results = Object.fromEntries(
        keys.map((flagKey) => {
          const evaluation = evaluate(snapshot.flags[flagKey], context, snapshot.segments, null);
          // Rule ids can describe the targeting ("staff", "enterprise-eu"); browsers only learn the reason kind.
          const reason = key.kind === 'CLIENT' ? { kind: evaluation.reason.kind } : evaluation.reason;
          return [flagKey, { value: evaluation.value, variation: evaluation.variation, reason }];
        }),
      );
      return { environment: snapshot.environment, version: snapshot.version, flags: results };
    },
  );
};
