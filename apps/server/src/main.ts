import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import { pino } from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { seedDemo } from './seed.js';

const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie'] });
const db = createDb(config.DATABASE_URL);

if (config.SEED_DEMO) await seedDemo(db, logger);

const app = await buildApp({
  db,
  logger,
  trustProxy: true,
  session: { ttlHours: config.SESSION_TTL_HOURS, secureCookie: config.SESSION_SECURE_COOKIE },
});

const dashboard = config.DASHBOARD_DIR ? path.resolve(config.DASHBOARD_DIR) : null;
if (dashboard && existsSync(dashboard)) {
  await app.register(fastifyStatic, { root: dashboard, wildcard: false, maxAge: '1h', immutable: false });
  app.get('/assets/*', (request, reply) =>
    reply.sendFile(request.url.slice(1), { maxAge: 31_536_000_000, immutable: true }),
  );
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
