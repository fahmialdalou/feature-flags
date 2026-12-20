import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createDb } from '../../src/db.js';
import { seedDemo } from '../../src/seed.js';

export const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://switchyard:switchyard@localhost:5434/switchyard_test';

export default async function setup() {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  // The least-privilege application role, as compose creates it; migrations grant it its privileges.
  const admin = createDb(TEST_DATABASE_URL);
  await admin.$executeRawUnsafe(
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'switchyard_app') THEN CREATE ROLE switchyard_app NOLOGIN; END IF; END $$`,
  );
  await admin.$disconnect();
  // Non-destructive on purpose: the audit table rejects DELETE and TRUNCATE, so tests never clean up.
  // They create uniquely named records and read current versions instead of assuming an empty database.
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
  const db = createDb(TEST_DATABASE_URL);
  await seedDemo(db, { info: () => undefined });
  await db.$disconnect();
}
