import { describe, expect, it } from 'vitest';
import { login, unique, useApp } from './helpers.js';

const h = useApp();

type Role = 'viewer' | 'editor' | 'owner';
const ROLES: Role[] = ['viewer', 'editor', 'owner'];

async function status(role: Role, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) {
  const cookie = await login(h.app, role);
  return (await h.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })).statusCode;
}

async function currentVersion(flag: string, environment: string) {
  const row = await h.db.flagEnvironment.findFirstOrThrow({
    where: { flag: { key: flag }, environment: { key: environment } },
  });
  return row.version;
}

describe('role matrix', () => {
  const cases: Array<{ name: string; allowed: Role[]; run: (role: Role) => Promise<number> }> = [
    { name: 'read flags', allowed: ['viewer', 'editor', 'owner'], run: (role) => status(role, 'GET', '/api/flags') },
    {
      name: 'create a flag',
      allowed: ['editor', 'owner'],
      run: (role) =>
        status(role, 'POST', '/api/flags', {
          key: unique(role),
          name: 'x',
          variations: [
            { key: 'a', value: 1 },
            { key: 'b', value: 2 },
          ],
          offVariation: 'a',
          onVariation: 'b',
        }),
    },
    {
      name: 'change a flag in staging',
      allowed: ['editor', 'owner'],
      run: async (role) =>
        status(role, 'PATCH', '/api/flags/search-ranking/environments/staging', {
          version: await currentVersion('search-ranking', 'staging'),
        }),
    },
    {
      name: 'change a flag in protected production',
      allowed: ['owner'],
      run: async (role) =>
        status(role, 'PATCH', '/api/flags/search-ranking/environments/production', {
          version: await currentVersion('search-ranking', 'production'),
        }),
    },
    {
      name: 'list staging API keys',
      allowed: ['editor', 'owner'],
      run: (role) => status(role, 'GET', '/api/environments/staging/keys'),
    },
    {
      name: 'list production API keys',
      allowed: ['owner'],
      run: (role) => status(role, 'GET', '/api/environments/production/keys'),
    },
    {
      name: 'create a segment',
      allowed: ['editor', 'owner'],
      run: (role) => status(role, 'POST', '/api/segments', { key: unique(`seg-${role}`), name: 'x' }),
    },
  ];

  for (const testCase of cases) {
    it(testCase.name, async () => {
      for (const role of ROLES) {
        const code = await testCase.run(role);
        if (testCase.allowed.includes(role)) expect(code, role).toBeLessThan(300);
        else expect(code, role).toBe(403);
      }
    });
  }

  it('requires a session for every admin route', async () => {
    for (const url of ['/api/flags', '/api/segments', '/api/environments', '/api/audit']) {
      expect((await h.app.inject({ url })).statusCode, url).toBe(401);
    }
  });
});
