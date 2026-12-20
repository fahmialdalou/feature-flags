import { afterAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/auth/crypto.js';
import { createDb } from '../../src/db.js';
import { activeDemoAccounts, DEMO_USERS } from '../../src/seed.js';
import { TEST_DATABASE_URL } from './global-setup.js';

const db = createDb(TEST_DATABASE_URL);
afterAll(() => db.$disconnect());

describe('activeDemoAccounts', () => {
  it('finds seeded demo accounts that still accept the published password', async () => {
    expect(await activeDemoAccounts(db)).toEqual(DEMO_USERS.map((user) => user.email).sort());
  });

  it('stops reporting an account once its password has changed', async () => {
    const viewer = 'viewer@switchyard.test';
    const original = await db.user.findUniqueOrThrow({ where: { email: viewer }, select: { passwordHash: true } });
    await db.user.update({ where: { email: viewer }, data: { passwordHash: await hashPassword(crypto.randomUUID()) } });
    try {
      expect(await activeDemoAccounts(db)).not.toContain(viewer);
    } finally {
      await db.user.update({ where: { email: viewer }, data: { passwordHash: original.passwordHash } });
    }
  });
});
