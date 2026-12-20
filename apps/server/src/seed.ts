import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { pino } from 'pino';
import { generateApiKey } from './auth/api-keys.js';
import { hashPassword, verifyPassword } from './auth/crypto.js';
import { loadConfig } from './config.js';
import { createDb, type Db } from './db.js';
import { createFlag, updateFlagEnvironment, type User } from './services/flags.js';
import { createSegment } from './services/segments.js';

/** Local demo accounts. Never use these anywhere reachable from the internet. */
export const DEMO_PASSWORD = 'switchyard-demo';
export const DEMO_USERS = [
  { email: 'owner@switchyard.test', name: 'Olivia Owner', role: 'OWNER' },
  { email: 'editor@switchyard.test', name: 'Emil Editor', role: 'EDITOR' },
  { email: 'viewer@switchyard.test', name: 'Vera Viewer', role: 'VIEWER' },
] as const;

const ENVIRONMENTS = [
  { key: 'development', name: 'Development', protected: false, sortOrder: 0 },
  { key: 'staging', name: 'Staging', protected: false, sortOrder: 1 },
  { key: 'production', name: 'Production', protected: true, sortOrder: 2 },
];

/** Demo accounts that still accept the published demo password. */
export async function activeDemoAccounts(db: Db): Promise<string[]> {
  const users = await db.user.findMany({
    where: { email: { in: DEMO_USERS.map((user) => user.email) } },
    select: { email: true, passwordHash: true },
  });
  const active = await Promise.all(
    users.map(async (user) => ((await verifyPassword(DEMO_PASSWORD, user.passwordHash)) ? user.email : null)),
  );
  return active.filter((email): email is string => email !== null).sort();
}

/** Idempotent: does nothing when users already exist. */
export async function seedDemo(db: Db, logger: Pick<Logger, 'info'>): Promise<void> {
  if ((await db.user.count()) > 0) return;

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const [ownerRecord] = await Promise.all(
    DEMO_USERS.map((user) => db.user.create({ data: { ...user, passwordHash } })),
  );
  if (!ownerRecord) throw new Error('seed: owner was not created');
  const owner: User = { id: ownerRecord.id, email: ownerRecord.email, role: 'OWNER' };
  await db.environment.createMany({ data: ENVIRONMENTS });

  await createSegment(db, owner, {
    key: 'internal-staff',
    name: 'Internal staff',
    description: 'Everyone signed in with a company address.',
    included: [],
    excluded: [],
    rules: [{ clauses: [{ attribute: 'email', op: 'endsWith', values: ['@switchyard.test'] }] }],
  });
  await createSegment(db, owner, {
    key: 'beta-testers',
    name: 'Beta testers',
    description: 'Customers who opted in to early features.',
    included: ['user-1001', 'user-1002', 'user-1003'],
    excluded: [],
    rules: [],
  });

  await createFlag(db, owner, {
    key: 'new-checkout',
    name: 'New checkout',
    description: 'One-page checkout. Rolling out gradually in production.',
    variations: [
      { key: 'off', name: 'Old checkout', value: false },
      { key: 'on', name: 'New checkout', value: true },
    ],
    clientSide: true,
    offVariation: 'off',
    onVariation: 'on',
  });
  await createFlag(db, owner, {
    key: 'search-ranking',
    name: 'Search ranking',
    description: 'Ranking model used for product search.',
    variations: [
      { key: 'bm25', name: 'BM25', value: { model: 'bm25', boostInStock: false } },
      { key: 'hybrid', name: 'Hybrid', value: { model: 'hybrid', boostInStock: true } },
    ],
    clientSide: false,
    offVariation: 'bm25',
    onVariation: 'hybrid',
  });
  await createFlag(db, owner, {
    key: 'free-shipping-banner',
    name: 'Free shipping banner',
    description: 'Banner text above the header.',
    variations: [
      { key: 'none', name: 'No banner', value: '' },
      { key: 'eur-50', name: 'Over €50', value: 'Free shipping over €50' },
      { key: 'eur-30', name: 'Over €30', value: 'Free shipping over €30' },
    ],
    clientSide: true,
    offVariation: 'none',
    onVariation: 'eur-50',
  });

  for (const environment of ['development', 'staging']) {
    await updateFlagEnvironment(db, owner, 'new-checkout', environment, { version: 1, enabled: true });
  }
  await updateFlagEnvironment(db, owner, 'new-checkout', 'production', {
    version: 1,
    enabled: true,
    rules: [
      {
        id: 'staff',
        description: 'Staff always see it',
        clauses: [{ segment: 'internal-staff' }],
        serve: { variation: 'on' },
      },
      { id: 'beta', description: 'Beta testers', clauses: [{ segment: 'beta-testers' }], serve: { variation: 'on' } },
    ],
    fallthrough: {
      rollout: [
        { variation: 'on', weight: 25_000 },
        { variation: 'off', weight: 75_000 },
      ],
    },
  });
  await updateFlagEnvironment(db, owner, 'search-ranking', 'staging', {
    version: 1,
    enabled: true,
    fallthrough: {
      rollout: [
        { variation: 'hybrid', weight: 50_000 },
        { variation: 'bm25', weight: 50_000 },
      ],
      bucketBy: 'sessionId',
    },
  });
  await updateFlagEnvironment(db, owner, 'free-shipping-banner', 'production', {
    version: 1,
    enabled: true,
    rules: [
      {
        id: 'dach',
        description: 'Lower threshold in Germany, Austria and Switzerland',
        clauses: [{ attribute: 'country', op: 'in', values: ['DE', 'AT', 'CH'] }],
        serve: { variation: 'eur-30' },
      },
    ],
  });

  const development = await db.environment.findUniqueOrThrow({ where: { key: 'development' } });
  const keys = [];
  for (const kind of ['SERVER', 'CLIENT'] as const) {
    const { secret, hash, prefix } = generateApiKey(kind);
    await db.apiKey.create({
      data: {
        environmentId: development.id,
        kind,
        name: `Demo ${kind.toLowerCase()} key`,
        prefix,
        hash,
        createdById: owner.id,
      },
    });
    keys.push(`${kind.toLowerCase()}: ${secret}`);
  }
  logger.info(
    { users: DEMO_USERS.map((user) => user.email), password: DEMO_PASSWORD },
    `demo data seeded; development API keys (shown once) — ${keys.join(', ')}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = createDb(loadConfig().DATABASE_URL);
  await seedDemo(db, pino({ transport: { target: 'pino-pretty' } }));
  await db.$disconnect();
}
