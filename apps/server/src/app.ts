import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyServerOptions } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Db } from './db.js';
import { HttpError } from './errors.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes, type LoginLimits } from './routes/auth.js';
import { sdkRoutes } from './routes/sdk.js';
import { SnapshotStore } from './services/snapshot.js';
import type { SessionOptions } from './auth/session.js';

export type AppOptions = {
  db: Db;
  session: SessionOptions;
  logger?: FastifyServerOptions['logger'] | FastifyBaseLogger;
  trustProxy?: boolean | number | string[];
  limits?: Partial<Limits>;
};

export type Limits = LoginLimits & { sdkPerMinute: number };

export const DEFAULT_LIMITS: Limits = {
  sdkPerMinute: 3000,
  perIpPerMinute: 30,
  failuresPerAccount: 10,
  windowMinutes: 15,
};

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** The host of an Origin header, or null for `null`, opaque or malformed origins (which never match). */
function originHost(origin: string): string | null {
  try {
    return new URL(origin).host || null;
  } catch {
    return null;
  }
}

export async function buildApp(options: AppOptions) {
  const app = Fastify({
    ...(options.logger && typeof options.logger === 'object' && 'child' in options.logger
      ? { loggerInstance: options.logger }
      : { logger: options.logger ?? false }),
    trustProxy:
      typeof options.trustProxy === 'number'
        ? (_address: string, hop: number) => hop < (options.trustProxy as number)
        : (options.trustProxy ?? false),
    bodyLimit: 512 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  // Cookie-authenticated mutations must come from this origin: SameSite=Strict plus an Origin check,
  // and a JSON content type, which a cross-site form cannot send without a CORS preflight.
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/') || !UNSAFE.has(request.method)) return;
    const origin = request.headers.origin;
    // request.host honours X-Forwarded-Host only when the proxy is trusted.
    if (origin !== undefined && originHost(origin) !== request.host) {
      throw new HttpError(403, 'forbidden', 'Cross-origin request rejected');
    }
    const hasBody =
      Number(request.headers['content-length'] ?? 0) > 0 || request.headers['transfer-encoding'] !== undefined;
    if (hasBody && !(request.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new HttpError(415, 'unsupported_media_type', 'Send JSON');
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.message, details: error.details });
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.status(422).send({
        error: 'invalid',
        message: 'Request validation failed',
        details: error.validation.map((issue) => ({ path: issue.instancePath, message: issue.message })),
      });
    }
    // A unique constraint lost to a concurrent create: the same answer the pre-check would have given.
    if ((error as { code?: unknown }).code === 'P2002') {
      return reply.status(409).send({ error: 'conflict', message: 'It already exists' });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      const code = status === 429 ? 'rate_limited' : status === 413 ? 'payload_too_large' : 'bad_request';
      return reply.status(status).send({ error: code, message: (error as Error).message });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong' });
  });

  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const snapshots = new SnapshotStore(options.db);
  app.get('/healthz', () => ({ status: 'ok' }));
  app.get('/readyz', async (_request, reply) => {
    try {
      await options.db.$queryRaw`SELECT 1`;
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  await app.register(authRoutes, { prefix: '/api/auth', db: options.db, session: options.session, limits });
  await app.register(adminRoutes, { prefix: '/api', db: options.db, snapshots });
  await app.register(sdkRoutes, { prefix: '/sdk/v1', db: options.db, snapshots, perMinute: limits.sdkPerMinute });
  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
