import { describe, expect, it } from 'vitest';
import { createEnvironment, createUser } from '../../src/services/setup.js';
import { unique, useApp } from './helpers.js';

const h = useApp();

describe('first-run setup', () => {
  it('creates an environment with a switched-off configuration for every flag, and audits it', async () => {
    const key = unique('env');
    const environment = await createEnvironment(h.db, { key, name: 'Preview', protected: true });
    const [flags, configs] = await Promise.all([
      h.db.flag.count(),
      h.db.flagEnvironment.findMany({ where: { environmentId: environment.id } }),
    ]);
    expect(configs).toHaveLength(flags);
    expect(configs.every((config) => !config.enabled)).toBe(true);
    const entry = await h.db.auditLog.findFirstOrThrow({ where: { entityType: 'environment', entityKey: key } });
    expect(entry.actorEmail).toBe('setup-cli');
    await expect(createEnvironment(h.db, { key, name: 'Again', protected: false })).rejects.toThrow(/already exists/);
  });

  it('creates a user who can sign in, and refuses short passwords and duplicates', async () => {
    const email = `${unique('person')}@switchyard.test`;
    await expect(createUser(h.db, { email, name: 'P', role: 'EDITOR', password: 'short' })).rejects.toThrow(/12/);
    await createUser(h.db, {
      email: email.toUpperCase(),
      name: 'P',
      role: 'EDITOR',
      password: 'correct-horse-battery',
    });
    const login = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'correct-horse-battery' },
    });
    expect(login.statusCode).toBe(200);
    await expect(
      createUser(h.db, { email, name: 'P', role: 'EDITOR', password: 'correct-horse-battery' }),
    ).rejects.toThrow(/already exists/);
  });
});
