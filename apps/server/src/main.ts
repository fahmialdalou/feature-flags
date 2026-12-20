import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import { pino } from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { activeDemoAccounts, seedDemo } from './seed.js';

const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie'] });
const db = createDb(config.DATABASE_URL);

if (config.SEED_DEMO) {
  logger.warn('SEED_DEMO is on: demo accounts with a published password exist. Local use only.');
  await seedDemo(db, logger);
} else {
  const demoAccounts = await activeDemoAccounts(db);
  if (demoAccounts.length > 0) {
    throw new Error(
      `Demo accounts still use the published demo password (${demoAccounts.join(', ')}). Change their passwords or remove them before running without SEED_DEMO.`,
    );
  }
}

const app = await buildApp({
  db,
  logger,
  trustProxy: config.TRUST_PROXY,
  limits: {
    sdkPerMinute: config.SDK_RATE_LIMIT_PER_MINUTE,
    perIpPerMinute: config.LOGIN_RATE_LIMIT_PER_MINUTE,
    failuresPerAccount: config.LOGIN_MAX_FAILURES,
    windowMinutes: config.LOGIN_LOCKOUT_MINUTES,
  },
  session: { ttlHours: config.SESSION_TTL_HOURS, secureCookie: config.SESSION_SECURE_COOKIE },
});

const dashboard = config.DASHBOARD_DIR ? path.resolve(config.DASHBOARD_DIR) : null;
if (dashboard && existsSync(dashboard)) {
  // Hashed assets never change; index.html must be revalidated so a deploy is picked up at once.
  await app.register(fastifyStatic, {
    root: dashboard,
    wildcard: false,
    cacheControl: false,
    setHeaders: (response, filePath) => {
      void response.header(
        'cache-control',
        filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });
  app.setNotFoundHandler((request, reply) => {
    if (request.method !== 'GET' || request.url.startsWith('/api/') || request.url.startsWith('/sdk/')) {
      return reply.status(404).send({ error: 'not_found', message: 'Route not found' });
    }
    return reply.header('cache-control', 'no-cache').sendFile('index.html');
  });
}

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  const timer = setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  await db.$disconnect();
  clearTimeout(timer);
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
