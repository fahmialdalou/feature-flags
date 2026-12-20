import {
  evaluate,
  flagFor,
  type Flag,
  type Rule,
  type Serve,
  type Target,
  type Variation,
} from '@switchyard/evaluator';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { generateApiKey } from '../auth/api-keys.js';
import { can } from '../auth/rbac.js';
import { requireUser } from '../auth/session.js';
import type { Db, Prisma } from '../db.js';
import { forbidden, notFound } from '../errors.js';
import {
  contextSchema,
  createFlagSchema,
  flagEnvironmentPatch,
  keySchema,
  segmentPatch,
  segmentSchema,
  updateFlagSchema,
} from '../schemas.js';
import { audit } from '../services/audit.js';
import { createFlag, updateFlag, updateFlagEnvironment } from '../services/flags.js';
import { createSegment, updateSegment } from '../services/segments.js';
import type { SnapshotStore } from '../services/snapshot.js';

const flagParams = z.object({ key: keySchema });
/** Targets and segment member lists can hold 10,000 ids of up to 256 characters each. */
const LARGE_BODY = 8 * 1024 * 1024;
const flagEnvParams = z.object({ key: keySchema, environment: keySchema });

function environmentView(row: {
  enabled: boolean;
  offVariation: string;
  targets: Prisma.JsonValue;
  rules: Prisma.JsonValue;
  fallthrough: Prisma.JsonValue;
  version: number;
  updatedAt: Date;
}) {
  return {
    enabled: row.enabled,
    offVariation: row.offVariation,
    targets: row.targets as Target[],
    rules: row.rules as Rule[],
    fallthrough: row.fallthrough as Serve,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

export const adminRoutes: FastifyPluginAsyncZod<{ db: Db; snapshots: SnapshotStore }> = async (
  app,
  { db, snapshots },
) => {
  app.get('/environments', async (request) => {
    await requireUser(db, request);
    return db.environment.findMany({
      orderBy: { sortOrder: 'asc' },
      select: { key: true, name: true, protected: true, configVersion: true },
    });
  });

  app.get(
    '/flags',
    { schema: { querystring: z.object({ archived: z.enum(['true', 'false']).default('false') }) } },
    async (request) => {
      await requireUser(db, request);
      const flags = await db.flag.findMany({
        where: { archived: request.query.archived === 'true' },
        orderBy: { key: 'asc' },
        include: { environments: { include: { environment: { select: { key: true } } } } },
      });
      return flags.map((flag) => ({
        key: flag.key,
        name: flag.name,
        description: flag.description,
        archived: flag.archived,
        clientSide: flag.clientSide,
        updatedAt: flag.updatedAt,
        environments: Object.fromEntries(
          flag.environments.map((row) => [
            row.environment.key,
            { enabled: row.enabled, rules: (row.rules as Rule[]).length },
          ]),
        ),
      }));
    },
  );

  app.post('/flags', { schema: { body: createFlagSchema } }, async (request, reply) => {
    const user = await requireUser(db, request);
    const flag = await createFlag(db, user, request.body as typeof request.body & { variations: Variation[] });
    return reply.status(201).send({ key: flag.key });
  });

  app.get('/flags/:key', { schema: { params: flagParams } }, async (request) => {
    await requireUser(db, request);
    const flag = await db.flag.findUnique({
      where: { key: request.params.key },
      include: { environments: { include: { environment: true } } },
    });
    if (!flag) throw notFound('Flag');
    return {
      key: flag.key,
      name: flag.name,
      description: flag.description,
      archived: flag.archived,
      clientSide: flag.clientSide,
      variations: flag.variations as Variation[],
      createdAt: flag.createdAt,
      updatedAt: flag.updatedAt,
      environments: Object.fromEntries(flag.environments.map((row) => [row.environment.key, environmentView(row)])),
    };
  });

  app.patch('/flags/:key', { schema: { params: flagParams, body: updateFlagSchema } }, async (request) => {
    const user = await requireUser(db, request);
    const flag = await updateFlag(db, user, request.params.key, request.body);
    return {
      key: flag.key,
      name: flag.name,
      description: flag.description,
      archived: flag.archived,
      clientSide: flag.clientSide,
    };
  });

  app.patch(
    '/flags/:key/environments/:environment',
    { schema: { params: flagEnvParams, body: flagEnvironmentPatch }, bodyLimit: LARGE_BODY },
    async (request) => {
      const user = await requireUser(db, request);
      return updateFlagEnvironment(db, user, request.params.key, request.params.environment, request.body);
    },
  );

  /** Evaluates a flag for a context against the saved configuration, exactly as an SDK would. */
  app.post(
    '/flags/:key/environments/:environment/preview',
    { schema: { params: flagEnvParams, body: z.object({ context: contextSchema }) } },
    async (request) => {
      await requireUser(db, request);
      const environment = await db.environment.findUnique({ where: { key: request.params.environment } });
      if (!environment) throw notFound('Environment');
      const snapshot = await snapshots.get(environment.id);
      const flag: Flag | undefined = snapshot ? flagFor(snapshot, request.params.key) : undefined;
      if (!flag) throw notFound('Flag');
      return evaluate(flag, request.body.context, snapshot?.segments ?? {}, null);
    },
  );

  app.get('/segments', async (request) => {
    await requireUser(db, request);
    const segments = await db.segment.findMany({ orderBy: { key: 'asc' } });
    return segments.map((segment) => ({
      key: segment.key,
      name: segment.name,
      description: segment.description,
      included: segment.included.length,
      excluded: segment.excluded.length,
      rules: (segment.rules as unknown[]).length,
      updatedAt: segment.updatedAt,
    }));
  });

  app.get('/segments/:key', { schema: { params: flagParams } }, async (request) => {
    await requireUser(db, request);
    const segment = await db.segment.findUnique({ where: { key: request.params.key } });
    if (!segment) throw notFound('Segment');
    return segment;
  });

  app.post('/segments', { schema: { body: segmentSchema }, bodyLimit: LARGE_BODY }, async (request, reply) => {
    const user = await requireUser(db, request);
    const segment = await createSegment(db, user, request.body);
    return reply.status(201).send({ key: segment.key });
  });

  app.patch(
    '/segments/:key',
    { schema: { params: flagParams, body: segmentPatch }, bodyLimit: LARGE_BODY },
    async (request) => {
      const user = await requireUser(db, request);
      return updateSegment(db, user, request.params.key, request.body);
    },
  );

  app.get(
    '/environments/:environment/keys',
    { schema: { params: z.object({ environment: keySchema }) } },
    async (request) => {
      const user = await requireUser(db, request);
      const environment = await db.environment.findUnique({ where: { key: request.params.environment } });
      if (!environment) throw notFound('Environment');
      if (!can(user.role, 'apikey:manage', environment)) throw forbidden();
      return db.apiKey.findMany({
        where: { environmentId: environment.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, kind: true, prefix: true, createdAt: true, lastUsedAt: true, revokedAt: true },
      });
    },
  );

  app.post(
    '/environments/:environment/keys',
    {
      schema: {
        params: z.object({ environment: keySchema }),
        body: z.object({ name: z.string().min(1).max(80), kind: z.enum(['SERVER', 'CLIENT']) }),
      },
    },
    async (request, reply) => {
      const user = await requireUser(db, request);
      const environment = await db.environment.findUnique({ where: { key: request.params.environment } });
      if (!environment) throw notFound('Environment');
      if (!can(user.role, 'apikey:manage', environment)) throw forbidden();
      const { secret, hash, prefix } = generateApiKey(request.body.kind);
      const key = await db.$transaction(async (tx) => {
        const created = await tx.apiKey.create({
          data: {
            environmentId: environment.id,
            kind: request.body.kind,
            name: request.body.name,
            prefix,
            hash,
            createdById: user.id,
          },
        });
        await audit(tx, user, {
          action: 'apiKey.created',
          entityType: 'apiKey',
          entityKey: prefix,
          environment: environment.key,
          after: { name: created.name, kind: created.kind, prefix },
        });
        return created;
      });
      return reply.status(201).send({ id: key.id, name: key.name, kind: key.kind, prefix, secret });
    },
  );

  app.delete('/keys/:id', { schema: { params: z.object({ id: z.uuid() }) } }, async (request, reply) => {
    const user = await requireUser(db, request);
    const key = await db.apiKey.findUnique({ where: { id: request.params.id }, include: { environment: true } });
    if (!key) throw notFound('API key');
    if (!can(user.role, 'apikey:manage', key.environment)) throw forbidden();
    if (!key.revokedAt) {
      await db.$transaction(async (tx) => {
        await tx.apiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
        await audit(tx, user, {
          action: 'apiKey.revoked',
          entityType: 'apiKey',
          entityKey: key.prefix,
          environment: key.environment.key,
          before: { name: key.name, kind: key.kind, prefix: key.prefix },
        });
      });
    }
    return reply.status(204).send();
  });

  app.get(
    '/audit',
    {
      schema: {
        querystring: z.object({
          entityType: z.enum(['flag', 'segment', 'apiKey', 'session', 'user', 'environment']).optional(),
          entityKey: z.string().max(64).optional(),
          before: z.coerce.bigint().positive().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      },
    },
    async (request) => {
      await requireUser(db, request);
      const { entityType, entityKey, before, limit } = request.query;
      const rows = await db.auditLog.findMany({
        where: {
          ...(entityType ? { entityType } : {}),
          ...(entityKey ? { entityKey } : {}),
          ...(before ? { id: { lt: before } } : {}),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      return {
        entries: page.map((row) => ({ ...row, id: row.id.toString() })),
        next: rows.length > limit ? (page.at(-1)?.id.toString() ?? null) : null,
      };
    },
  );
};
